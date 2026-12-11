import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { createCommercialReleaseGate as createDomainCommercialReleaseGate } from "../src/domain/commercialReleaseGate.ts";
import { createCommercialReleaseGate as createCliCommercialReleaseGate } from "./verify-commercial-release-bundle.mjs";

const fixtureRoot = `.artifacts/verify-commercial-release-bundle-test-${process.pid}`;
const fixturePath = `${fixtureRoot}/support-bundle.json`;

describe("commercial release bundle verifier CLI", () => {
  afterEach(() => {
    rmSync(fixtureRoot, { recursive: true, force: true });
  });

  it("passes a redacted commercial support bundle", () => {
    writeBundle({
      diagnostics: {
        api: {
          youtubeAccessToken: "[redacted]",
          twitchOauthToken: "[redacted]",
          serialized: '{"apiKey":"[redacted]","nestedClientSecret":"[redacted]"}'
        }
      }
    });

    const result = runVerifier();

    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Can release: yes");
  });

  it("blocks visible Live2D scenes whose retained native rows report zero sources", () => {
    writeBundle({ scene: visibleLive2DScene() });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Validation evidence manifest");
    expect(result.stdout).toContain("Can release: no");
  });

  it.each([
    ["development SDK mode", { nativeRuntimeLive2dSdkMode: "development" }],
    ["missing release trust", { nativeRuntimeLive2dSdkReleaseTrustVerified: false }]
  ])("blocks Live2D release proof with %s", (_label, override) => {
    writeBundle({
      scene: visibleLive2DScene(),
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", live2DManifestProof("ios")),
          manifestRun("android", "svr1-android", {
            ...live2DManifestProof("android"),
            ...override
          })
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Validation evidence manifest");
  });

  it("accepts a Live2D-only avatar-motion claim backed by release proof on both platforms", () => {
    writeBundle(live2dOnlyAvatarMotionPatch());

    const result = runVerifier();

    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("Can release: yes");
    expect(result.status).toBe(0);
  });

  it.each([
    ["a development SDK", () => ({ nativeRuntimeLive2dSdkMode: "development" })],
    ["missing release trust", () => ({ nativeRuntimeLive2dSdkReleaseTrustVerified: false })],
    [
      "a loading renderer",
      () => ({
        nativeRuntimeLive2dRendererStatus: "loading",
        nativeRuntimeLive2dRenderedSourceCount: 0,
        nativeRuntimeLive2dRenderMissingCount: 1,
        nativeRuntimeLive2dRenderedPixelCount: 0,
        nativeRuntimeLive2dPoseAppliedSourceCount: 0
      })
    ],
    [
      "the other OS backend",
      (platform) => ({
        nativeRuntimeLive2dRendererBackend: platform === "ios" ? "cubism-native-opengles" : "cubism-native-metal"
      })
    ],
    ["zero Live2D sources", () => ({ nativeRuntimeLive2dSourceCount: 0 })]
  ])("rejects Live2D-only avatar-motion claims without release proof: %s", (_label, override) => {
    writeBundle(live2dOnlyAvatarMotionPatch());
    expect(runVerifier().status).toBe(0);

    writeBundle(live2dOnlyAvatarMotionPatch(override));
    const result = runVerifier();

    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain("iOS avatar-motion proof is claimed by summary");
    expect(result.stdout).toContain("Android avatar-motion proof is claimed by summary");
  });

  it("keeps domain and CLI gate issues, summary, and primary action in exact parity", () => {
    const generatedAt = "2026-06-23T12:00:00.000Z";
    const options = { now: new Date(generatedAt), maxBundleAgeHours: 24 };
    const bundle = createBundle({ generatedAt });
    const domainGate = createDomainCommercialReleaseGate(bundle, options);
    const cliGate = createCliCommercialReleaseGate(bundle, options);

    expect(cliGate).toMatchObject({
      canRelease: domainGate.canRelease,
      status: domainGate.status,
      bundleAgeHours: domainGate.bundleAgeHours,
      issues: domainGate.issues,
      summary: domainGate.summary,
      primaryAction: domainGate.primaryAction
    });

    const missingSummaryBundle = createBundle({ generatedAt });
    delete missingSummaryBundle.summary;
    const missingDomainGate = createDomainCommercialReleaseGate(missingSummaryBundle, options);
    const missingCliGate = createCliCommercialReleaseGate(missingSummaryBundle, options);
    expect(missingCliGate.issues).toEqual(missingDomainGate.issues);
    expect(missingCliGate.primaryAction).toBe(missingDomainGate.primaryAction);

    const missingIdentityBundle = createBundle({ generatedAt });
    delete missingIdentityBundle.app;
    const missingIdentityDomainGate = createDomainCommercialReleaseGate(missingIdentityBundle, options);
    const missingIdentityCliGate = createCliCommercialReleaseGate(missingIdentityBundle, options);
    expect(missingIdentityCliGate.issues).toEqual(missingIdentityDomainGate.issues);
    expect(missingIdentityCliGate.primaryAction).toBe(missingIdentityDomainGate.primaryAction);

    const multipleFailureBundle = createBundle({ generatedAt });
    multipleFailureBundle.evidencePersistence = {
      ...readyEvidencePersistence(),
      pendingCount: 1,
      validationRuns: { status: "ready", pendingCount: 1, message: "" }
    };
    multipleFailureBundle.summary.preflightStatus = "blocked";
    multipleFailureBundle.summary.launchBlockCount = 1;
    const multipleFailureDomainGate = createDomainCommercialReleaseGate(multipleFailureBundle, options);
    const multipleFailureCliGate = createCliCommercialReleaseGate(multipleFailureBundle, options);
    expect(multipleFailureCliGate.issues).toEqual(multipleFailureDomainGate.issues);
    expect(multipleFailureCliGate.primaryAction).toBe(multipleFailureDomainGate.primaryAction);

    const manifestFailureBundle = createBundle({ generatedAt });
    manifestFailureBundle.summary.validationEvidenceRunManifest[0].sceneFingerprint = "scene1-mismatch";
    const manifestFailureDomainGate = createDomainCommercialReleaseGate(manifestFailureBundle, options);
    const manifestFailureCliGate = createCliCommercialReleaseGate(manifestFailureBundle, options);
    expect(manifestFailureCliGate.issues).toEqual(manifestFailureDomainGate.issues);
    expect(manifestFailureCliGate.primaryAction).toBe(manifestFailureDomainGate.primaryAction);
  });

  it.each([
    [
      "visible text without rendered program output",
      (summary) => {
        summary.textOverlayStatus = "pass";
        summary.textOverlayVisibleSourceCount = 1;
        summary.textOverlayRenderVisibleSourceCount = 0;
        summary.textOverlaySummary = "Visible text has no rendered program-output proof.";
        summary.textOverlayRecommendation = "Confirm text rendering before release.";
      }
    ],
    [
      "failed chat overlay evidence",
      (summary) => {
        summary.chatOverlayStatus = "fail";
        summary.chatOverlaySummary = "Chat overlay validation failed.";
        summary.chatOverlayRecommendation = "Resolve chat overlay blockers before release.";
      }
    ],
    [
      "enabled live captions without final cue evidence",
      (summary) => {
        summary.liveCaptionStatus = "pass";
        summary.liveCaptionEnabled = true;
        summary.liveCaptionRecognitionStatus = "listening";
        summary.liveCaptionVisibleRuntimeSourceCount = 1;
        summary.liveCaptionActiveCueCount = 1;
        summary.liveCaptionFinalCueCount = 0;
        summary.liveCaptionTranscriptCount = 0;
        summary.liveCaptionSummary = "Enabled live captions have no final cue evidence.";
        summary.liveCaptionRecommendation = "Confirm a final caption cue before release.";
      }
    ]
  ])("keeps domain and CLI issue parity for %s", (_label, mutateSummary) => {
    const generatedAt = "2026-06-23T12:00:00.000Z";
    const options = { now: new Date(generatedAt), maxBundleAgeHours: 24 };
    const bundle = createBundle({ generatedAt });
    mutateSummary(bundle.summary);

    const domainGate = createDomainCommercialReleaseGate(bundle, options);
    const cliGate = createCliCommercialReleaseGate(bundle, options);

    expect(cliGate.issues).toEqual(domainGate.issues);
    expect(cliGate.primaryAction).toBe(domainGate.primaryAction);
  });

  it("blocks support bundles without encrypted evidence persistence proof", () => {
    writeBundle({ evidencePersistence: undefined });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Encrypted evidence persistence");
    expect(result.stdout).toContain(
      "The support bundle is missing complete encrypted validation-run and session-summary persistence proof."
    );
  });

  it("blocks unavailable encrypted validation-run storage", () => {
    writeBundle({
      evidencePersistence: {
        ...readyEvidencePersistence(),
        status: "unavailable",
        validationRuns: {
          status: "unavailable",
          pendingCount: 0,
          message: "Validation-run encrypted storage could not be loaded or verified."
        }
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Validation-run persistence");
    expect(result.stdout).toContain("Encrypted validation-run persistence is unavailable.");
  });

  it("blocks loading encrypted session-summary storage", () => {
    writeBundle({
      evidencePersistence: {
        ...readyEvidencePersistence(),
        status: "loading",
        sessionSummaries: { status: "loading", pendingCount: 0, message: "" }
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Session-summary persistence");
    expect(result.stdout).toContain("Encrypted session-summary persistence is still loading.");
  });

  it("blocks pending unconfirmed validation runs and session summaries", () => {
    writeBundle({
      evidencePersistence: {
        ...readyEvidencePersistence(),
        pendingCount: 3,
        validationRuns: { status: "ready", pendingCount: 2, message: "" },
        sessionSummaries: { status: "ready", pendingCount: 1, message: "" }
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("2 validation runs await encrypted save and read-back confirmation.");
    expect(result.stdout).toContain("1 session summary awaits encrypted save and read-back confirmation.");
  });

  it("blocks aggregate persistence proof that disagrees with its history states", () => {
    writeBundle({
      evidencePersistence: {
        ...readyEvidencePersistence(),
        status: "unavailable",
        pendingCount: 1
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Encrypted evidence persistence aggregate status or pending count");
  });

  it.each([
    ["negative aggregate pending count", { ...readyEvidencePersistence(), pendingCount: -1 }],
    [
      "fractional validation pending count",
      {
        ...readyEvidencePersistence(),
        validationRuns: { status: "ready", pendingCount: 0.5, message: "" }
      }
    ],
    [
      "string session pending count",
      {
        ...readyEvidencePersistence(),
        sessionSummaries: { status: "ready", pendingCount: "0", message: "" }
      }
    ],
    [
      "unknown history status",
      {
        ...readyEvidencePersistence(),
        validationRuns: { status: "verified", pendingCount: 0, message: "" }
      }
    ]
  ])("blocks malformed encrypted persistence proof with %s", (_label, evidencePersistence) => {
    writeBundle({ evidencePersistence });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain(
      "The support bundle is missing complete encrypted validation-run and session-summary persistence proof."
    );
  });

  it("rejects warning-approved commercial support-bundle verification", () => {
    writeBundle();

    const result = spawnSync(
      process.execPath,
      ["scripts/verify-commercial-release-bundle.mjs", fixturePath, "--max-age-hours=24", "--allow-warnings"],
      {
        encoding: "utf8"
      }
    );

    expect(result.status).toBe(2);
    expect(result.stderr).toContain("Usage:");
    expect(result.stderr).toContain("--allow-warnings is not supported for commercial release approval.");
    expect(result.stdout).not.toContain("Can release: yes");
  });

  it("blocks v21 support bundles without platform dashboard manifest proof", () => {
    writeBundle({
      app: {
        name: "MobileLiveCaster",
        reportVersion: 1,
        bundleVersion: 21
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Support bundle v21 is older than the required v64.");
  });

  it("blocks v63 support bundles because commercial mic-activity proof requires v64", () => {
    writeBundle({
      app: {
        name: "MobileLiveCaster",
        reportVersion: 1,
        bundleVersion: 63
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Support bundle v63 is older than the required v64.");
  });

  it("rejects string support bundle versions instead of coercing the schema", () => {
    writeBundle({
      app: {
        name: "MobileLiveCaster",
        reportVersion: 1,
        bundleVersion: "61"
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("[FAIL] Support bundle");
  });

  it("blocks support bundles without public launch confirmation summary evidence", () => {
    writeBundle({
      summary: {
        publicLaunchConfirmationEventCount: undefined
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Public launch confirmation audit");
  });

  it("blocks support bundles without an accepted final public launch confirmation", () => {
    writeBundle({
      summary: {
        publicLaunchConfirmationEventCount: 0,
        publicLaunchLastConfirmationStatus: "none",
        publicLaunchLastConfirmationAt: null,
        publicLaunchLastConfirmationMessage: ""
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Public launch confirmation audit");
    expect(result.stdout).toContain("The support bundle is missing valid public launch confirmation summary evidence.");
  });

  it("blocks support bundles generated after the verifier time", () => {
    writeBundle({
      generatedAt: new Date(Date.now() + 60_000).toISOString()
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("[FAIL] Support bundle freshness");
    expect(result.stdout).toContain("The support bundle generatedAt timestamp is in the future.");
  });

  it("blocks support bundles whose latest public launch confirmation was cancelled", () => {
    writeBundle({
      summary: {
        publicLaunchConfirmationEventCount: 2,
        publicLaunchLastConfirmationStatus: "cancelled",
        publicLaunchLastConfirmationMessage:
          "YouTube Public launch confirmation was cancelled by the operator. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready."
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Public launch confirmation audit");
    expect(result.stdout).toContain("The latest public launch confirmation was cancelled by the operator.");
  });

  it("blocks public launch confirmation events without target and checklist audit evidence", () => {
    writeBundle({
      summary: {
        publicLaunchConfirmationEventCount: 1,
        publicLaunchLastConfirmationStatus: "confirmed",
        publicLaunchLastConfirmationAt: "2026-06-23T11:28:00.000Z",
        publicLaunchLastConfirmationMessage: "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded."
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Public launch confirmation audit");
    expect(result.stdout).toContain("The support bundle is missing valid public launch confirmation summary evidence.");
  });

  it("blocks public launch confirmation events whose target differs from the current profile", () => {
    writeBundle({
      summary: {
        publicLaunchConfirmationEventCount: 1,
        publicLaunchLastConfirmationStatus: "confirmed",
        publicLaunchLastConfirmationAt: "2026-06-23T11:28:00.000Z",
        publicLaunchLastConfirmationMessage:
          "Twitch Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: Twitch, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready."
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Public launch confirmation audit");
    expect(result.stdout).toContain("The support bundle is missing valid public launch confirmation summary evidence.");
  });

  it("blocks public launch confirmation events without clean checklist counts", () => {
    writeBundle({
      summary: {
        publicLaunchConfirmationEventCount: 1,
        publicLaunchLastConfirmationStatus: "confirmed",
        publicLaunchLastConfirmationAt: "2026-06-23T11:28:00.000Z",
        publicLaunchLastConfirmationMessage:
          "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 8 pass / 1 warn / 0 fail, Public launch checklist still has warnings."
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Public launch confirmation audit");
    expect(result.stdout).toContain("The support bundle is missing valid public launch confirmation summary evidence.");
  });

  it("blocks YouTube public launch confirmation events without dashboard safety audit fragments", () => {
    writeBundle({
      summary: {
        publicLaunchConfirmationEventCount: 1,
        publicLaunchLastConfirmationStatus: "confirmed",
        publicLaunchLastConfirmationMessage:
          "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: YouTube Live. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready."
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Public launch confirmation audit");
    expect(result.stdout).toContain("The support bundle is missing valid public launch confirmation summary evidence.");
  });

  it("blocks YouTube public launch confirmation events when the retained broadcast status is already live", () => {
    writeBundle({
      summary: {
        publicLaunchConfirmationEventCount: 1,
        publicLaunchLastConfirmationStatus: "confirmed",
        publicLaunchLastConfirmationMessage:
          "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status live. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready."
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Public launch confirmation audit");
    expect(result.stdout).toContain("The support bundle is missing valid public launch confirmation summary evidence.");
  });

  it("blocks Twitch public launch confirmation events without channel safety audit fragments", () => {
    writeBundle({
      profile: {
        androidPublisherMode: "mediacodec",
        destination: {
          platform: "twitch",
          protocol: "rtmps"
        },
        platformPublishing: {
          privacyStatus: "public",
          youtubeBroadcastBoundStreamId: "stream-1"
        }
      },
      summary: {
        publicLaunchConfirmationEventCount: 1,
        publicLaunchLastConfirmationStatus: "confirmed",
        publicLaunchLastConfirmationMessage:
          "Twitch launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: Twitch Auto. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready.",
        platformPublishingFreshnessSummary: "Twitch dashboard status was checked 1 minutes ago.",
        validationEvidenceRunManifest: [twitchManifestRun("ios", "svr1-ios"), twitchManifestRun("android", "svr1-android")]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Public launch confirmation audit");
    expect(result.stdout).toContain("The support bundle is missing valid public launch confirmation summary evidence.");
  });

  it("blocks Twitch public launch confirmation events when the retained channel status is already live", () => {
    writeBundle({
      profile: {
        androidPublisherMode: "mediacodec",
        destination: {
          platform: "twitch",
          protocol: "rtmps"
        },
        platformPublishing: {
          privacyStatus: "public",
          youtubeBroadcastBoundStreamId: "stream-1"
        }
      },
      summary: {
        publicLaunchConfirmationEventCount: 1,
        publicLaunchLastConfirmationStatus: "confirmed",
        publicLaunchLastConfirmationMessage:
          "Twitch launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: Twitch Auto, category Just Chatting, category ID selected, channel status live. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready.",
        platformPublishingFreshnessSummary: "Twitch dashboard status was checked 1 minutes ago.",
        validationEvidenceRunManifest: [twitchManifestRun("ios", "svr1-ios"), twitchManifestRun("android", "svr1-android")]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Public launch confirmation audit");
    expect(result.stdout).toContain("The support bundle is missing valid public launch confirmation summary evidence.");
  });

  it("accepts Twitch confirmation evidence with retained category and channel audit fragments", () => {
    writeBundle({
      profile: {
        androidPublisherMode: "mediacodec",
        destination: {
          platform: "twitch",
          protocol: "rtmps"
        },
        platformPublishing: {
          privacyStatus: "public",
          youtubeBroadcastBoundStreamId: "stream-1"
        }
      },
      summary: {
        publicLaunchConfirmationEventCount: 1,
        publicLaunchLastConfirmationStatus: "confirmed",
        publicLaunchLastConfirmationMessage:
          "Twitch launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: Twitch Auto, category Just Chatting, category ID selected, channel status offline. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready.",
        platformPublishingFreshnessSummary: "Twitch dashboard status was checked 1 minutes ago.",
        validationEvidenceRunManifest: [twitchManifestRun("ios", "svr1-ios"), twitchManifestRun("android", "svr1-android")]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Can release: yes");
    expect(result.stdout).not.toContain("Public launch confirmation audit");
  });

  it("blocks public launch confirmation events recorded after the support bundle was generated", () => {
    writeBundle({
      generatedAt: "2026-06-23T11:30:00.000Z",
      summary: {
        publicLaunchConfirmationEventCount: 1,
        publicLaunchLastConfirmationStatus: "confirmed",
        publicLaunchLastConfirmationAt: "2026-06-23T11:31:00.000Z",
        publicLaunchLastConfirmationMessage:
          "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready."
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Public launch confirmation audit");
    expect(result.stdout).toContain("The support bundle is missing valid public launch confirmation summary evidence.");
  });

  it("blocks public launch confirmation events recorded before the latest platform dashboard evidence", () => {
    writeBundle({
      generatedAt: "2026-06-23T11:30:00.000Z",
      summary: {
        publicLaunchConfirmationEventCount: 1,
        publicLaunchLastConfirmationStatus: "confirmed",
        publicLaunchLastConfirmationAt: "2026-06-23T11:28:00.000Z",
        platformPublishingFreshnessCheckedAt: "2026-06-23T11:29:00.000Z",
        publicLaunchLastConfirmationMessage:
          "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready."
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Public launch confirmation audit");
    expect(result.stdout).toContain("The support bundle is missing valid public launch confirmation summary evidence.");
  });

  it("blocks public launch confirmation events recorded before the latest validation manifest evidence", () => {
    writeBundle({
      generatedAt: "2026-06-23T11:30:00.000Z",
      summary: {
        publicLaunchConfirmationEventCount: 1,
        publicLaunchLastConfirmationStatus: "confirmed",
        publicLaunchLastConfirmationAt: "2026-06-23T11:29:30.000Z",
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { createdAt: "2026-06-23T11:29:45.000Z" }),
          manifestRun("android", "svr1-android")
        ],
        publicLaunchLastConfirmationMessage:
          "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready."
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Public launch confirmation audit");
    expect(result.stdout).toContain("The support bundle is missing valid public launch confirmation summary evidence.");
  });

  it("blocks operator confirmation evidence that predates a successful stream start", () => {
    writeBundle({
      summary: {
        publicLaunchConfirmationEventCount: 1,
        publicLaunchLastConfirmationStatus: "confirmed",
        publicLaunchLastConfirmationMessage:
          "YouTube Public launch confirmation was accepted by the operator. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready."
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Public launch confirmation audit");
  });

  it("accepts confirmed public launch events with retained target and checklist audit evidence", () => {
    writeBundle({
      summary: {
        publicLaunchConfirmationEventCount: 1,
        publicLaunchLastConfirmationStatus: "confirmed",
        publicLaunchLastConfirmationMessage:
          "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready."
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Can release: yes");
    expect(result.stdout).not.toContain("Public launch confirmation audit");
    expect(result.stdout).not.toContain("The latest public launch confirmation was cancelled");
  });

  it("blocks current support bundles without scene fingerprint evidence", () => {
    writeBundle({
      summary: {
        sceneFingerprint: undefined
      },
      scene: {}
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Scene fingerprint");
    expect(result.stdout).toContain("Support bundle v64 is missing scene composition fingerprint evidence.");
  });

  it("blocks current support bundles with mismatched scene fingerprints", () => {
    writeBundle({
      summary: {
        sceneFingerprint: "scene1-summary"
      },
      scene: {
        fingerprint: "scene1-scene"
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Summary and scene fingerprint values do not match.");
  });

  it("blocks partially zeroed Live2D scene records that disagree with retained topology counts", () => {
    const scene = visibleLive2DScene();
    scene.sources = [];
    scene.live2dSourceCount = 0;
    writeBundle({
      scene,
      summary: { sourceCount: 1, visibleSourceCount: 1 }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Scene source integrity");
    expect(result.stdout).toContain("trusted scene identity do not agree");
  });

  it("blocks consistently zeroed Live2D records that retain the validated scene identity", () => {
    const scene = visibleLive2DScene();
    scene.sourceTopologyFingerprint = "scene-topology1-h741638a5-n2";
    scene.sourceCounts.live2d = 0;
    scene.visibleSourceCount = 0;
    scene.lockedSourceCount = 0;
    scene.live2dSourceCount = 0;
    scene.sources = [];
    writeBundle({
      scene,
      summary: {
        sceneFingerprint: visibleLive2DSceneFingerprint,
        sourceCount: 0,
        visibleSourceCount: 0,
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { sceneFingerprint: visibleLive2DSceneFingerprint }),
          manifestRun("android", "svr1-android", { sceneFingerprint: visibleLive2DSceneFingerprint })
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Scene source integrity");
    expect(result.stdout).toContain("trusted scene identity do not agree");
  });

  it("blocks current support bundles when retained validation runs are from another scene", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { sceneFingerprint: "scene1-other" }),
          manifestRun("android", "svr1-android", { sceneFingerprint: "scene1-other" })
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Validation evidence manifest");
    expect(result.stdout).toContain(`do not match the current scene fingerprint ${emptySceneFingerprint}`);
  });

  it("blocks current support bundles without native caption overlay summary evidence", () => {
    writeBundle({
      summary: {
        nativeCompositionCaptionOverlayCount: undefined
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Native caption overlay evidence");
    expect(result.stdout).toContain("missing native caption overlay count summary evidence");
  });

  it("blocks text overlay warning evidence", () => {
    writeBundle({
      summary: {
        textOverlayStatus: "warn",
        textOverlayLayoutRiskIssueCount: 1,
        textOverlaySummary: "1 visible text overlay may clip or be unreadable on mobile output.",
        textOverlayRecommendation: "Increase the text box before public launch."
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("[FAIL] Text overlay evidence");
    expect(result.stdout).toContain("Text overlay evidence");
    expect(result.stdout).toContain("Can release: no");
    expect(result.stdout).not.toContain("release warning");
  });

  it("blocks queued or expired timed text overlay evidence", () => {
    writeBundle({
      summary: {
        textOverlayStatus: "pass",
        textOverlayQueuedTimedManualSourceCount: 1,
        textOverlayExpiredTimedManualSourceCount: 1,
        textOverlaySummary: "1 timed text overlay is queued and 1 has expired.",
        textOverlayRecommendation: "Start or hide timed text overlays before launch."
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("[FAIL] Text overlay evidence");
    expect(result.stdout).toContain("1 timed text overlay is queued and 1 has expired.");
    expect(result.stdout).toContain("Can release: no");
  });

  it("blocks live caption warning evidence", () => {
    writeBundle({
      summary: {
        liveCaptionStatus: "warn",
        liveCaptionEnabled: true,
        liveCaptionRecognitionStatus: "listening",
        liveCaptionVisibleRuntimeSourceCount: 1,
        liveCaptionActiveCueCount: 0,
        liveCaptionFinalCueCount: 0,
        liveCaptionTranscriptCount: 0,
        liveCaptionSummary: "Live captions are listening, but no final caption cue has been confirmed in this session.",
        liveCaptionRecommendation: "Speak a short test phrase before public launch."
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("[FAIL] Live caption evidence");
    expect(result.stdout).toContain("Live caption evidence");
    expect(result.stdout).toContain("Can release: no");
    expect(result.stdout).not.toContain("release warning");
  });

  it("blocks chat overlay warning evidence", () => {
    writeBundle({
      summary: {
        chatOverlayStatus: "warn",
        chatOverlayOpaqueBackgroundIssueCount: 1,
        chatOverlayLayoutRiskIssueCount: 1,
        chatOverlaySummary: "1 visible chat overlay may clip comments or cover gameplay.",
        chatOverlayRecommendation: "Keep the chat overlay transparent and increase the chat box before launch."
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("[FAIL] Chat overlay evidence");
    expect(result.stdout).toContain("Chat overlay evidence");
    expect(result.stdout).toContain("Can release: no");
    expect(result.stdout).not.toContain("release warning");
  });

  it("blocks public launch checklist warnings", () => {
    writeBundle({
      summary: {
        publicLaunchStatus: "warning",
        publicLaunchWarningCount: 1
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("[FAIL] Public launch checklist");
    expect(result.stdout).toContain("platform-visible starts are locked");
    expect(result.stdout).toContain("Can release: no");
    expect(result.stdout).not.toContain("release warning");
  });

  it("blocks Go Live preflight warnings", () => {
    writeBundle({
      summary: {
        preflightStatus: "warning",
        launchWarningCount: 1
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("[FAIL] Go Live preflight");
    expect(result.stdout).toContain("clean preflight");
    expect(result.stdout).toContain("Can release: no");
    expect(result.stdout).not.toContain("release warning");
  });

  it("blocks commercial validation warnings and pending items", () => {
    writeBundle({
      summary: {
        validationWarningCount: 1,
        validationPendingCount: 1
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("[FAIL] Commercial validation");
    expect(result.stdout).toContain("Resolve every commercial validation warning");
    expect(result.stdout).toContain("Can release: no");
    expect(result.stdout).not.toContain("release warning");
  });

  it("blocks launch rehearsal warnings", () => {
    writeBundle({
      summary: {
        rehearsalWarningCount: 1,
        rehearsalSummary: "Private rehearsal has one warning.",
        rehearsalPrimaryAction: "Repeat the rehearsal until every warning is resolved."
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("[FAIL] Launch rehearsal");
    expect(result.stdout).toContain("Private rehearsal has one warning.");
    expect(result.stdout).toContain("Can release: no");
    expect(result.stdout).not.toContain("release warning");
  });

  it("blocks support bundles with failed completed stream-session evidence", () => {
    writeBundle({
      diagnostics: {
        session: sessionDiagnostics({
          historySummary: {
            stability: "unstable",
            failureCount: 1,
            totalFailureEvents: 2
          },
          lastSummary: {
            outcome: "fail",
            failureCount: 1,
            recoveryEventCount: 0,
            operationFailureCount: 1,
            platformApiFailureCount: 0,
            qualityUpdateFailureCount: 0,
            chatReconnectFailureCount: 0,
            chatSpeechFailureCount: 0
          }
        })
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("[FAIL] Stream session recovery evidence");
    expect(result.stdout).toContain("stream session evidence is not clean");
    expect(result.stdout).toContain("Can release: no");
  });

  it("blocks support bundles with recovery events before commercial release", () => {
    writeBundle({
      diagnostics: {
        session: sessionDiagnostics({
          historySummary: {
            stability: "watch",
            totalRecoveryEvents: 1
          },
          lastSummary: {
            outcome: "warn",
            failureCount: 0,
            recoveryEventCount: 1,
            operationFailureCount: 0,
            platformApiFailureCount: 0,
            qualityUpdateFailureCount: 0,
            chatReconnectFailureCount: 0,
            chatSpeechFailureCount: 0
          }
        })
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("[FAIL] Stream session recovery evidence");
    expect(result.stdout).toContain("Recent stream session evidence includes 1 recovery event(s); latest session includes 1.");
    expect(result.stdout).toContain("Can release: no");
  });

  it("blocks prefix-named token and API key leaks", () => {
    writeBundle({
      diagnostics: {
        api: {
          youtubeAccessToken: "youtube-access-token-secret",
          twitchOauthToken: "twitch-oauth-token-secret",
          serialized:
            '{"apiKey":"platform-api-key-secret","api_key":"platform-snake-api-key-secret","nestedClientSecret":"client-secret-value","oauth_token":"platform-snake-oauth-token-secret"} customOauthToken=custom-oauth-token-secret',
          headers:
            "X-API-Key: support-header-api-key-secret Client-Secret: support-header-client-secret OAuth-Token: support-header-oauth-token"
        }
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Support bundle privacy");
    expect(result.stdout).toContain("unredacted sensitive value");
  });

  it("blocks unredacted credential-bearing OAuth and webhook URLs", () => {
    writeBundle({
      diagnostics: {
        oauth: {
          callbackUrl: "mobilelivecaster://oauth/youtube?code=oauth-code-secret&state=oauth-state-secret",
          authorizationUrl:
            "https://accounts.google.com/o/oauth2/v2/auth?client_id=yt-client&redirect_uri=com.mobilelivecaster.app%3A%2Foauth%2Fyoutube&response_type=code&state=authorization-state-secret&code_challenge=pkce-challenge-secret&code_challenge_method=S256",
          activationUrl: "https://www.twitch.tv/activate?public=true&device-code=ABCD-EFGH",
          webhookUrl:
            "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz.ABCDEFGHIJKLMNOPQRSTUVWXYZ_1234567890"
        }
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Support bundle privacy");
    expect(result.stdout).toContain("unredacted sensitive value");
  });

  it("blocks unredacted Twitch IRC oauth tokens and RTMP publish URLs", () => {
    writeBundle({
      diagnostics: {
        ingest: {
          twitchIrc: "PASS oauth:token-token-1234",
          publishUrl: "rtmps://a.rtmps.youtube.com/live2/abcd-efgh-ijkl-mnop-qrst"
        }
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Support bundle privacy");
    expect(result.stdout).toContain("unredacted sensitive value");
  });

  it("blocks structured credential headers in release support bundles", () => {
    writeBundle({
      diagnostics: {
        api: {
          structuredHeaders:
            '{"X-API-Key":"alpha-alpha-alpha-1234"} headers["Client-Secret"] = "bravo-bravo-bravo-1234";'
        }
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Support bundle privacy");
    expect(result.stdout).toContain("unredacted sensitive value");
  });

  it("blocks high-signal API keys and token shapes in release support bundles", () => {
    const openAiKey = ["sk", "-proj-", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"].join("");
    const jwtToken = [
      "eyJhbGciOiJIUzI1NiJ9",
      "eyJzdWIiOiJyZWxlYXNlLWJ1bmRsZSJ9",
      "c2lnbmF0dXJlMTIzNDU2Nzg5MA"
    ].join(".");
    writeBundle({
      diagnostics: {
        api: {
          keys: `${openAiKey} ${jwtToken}`
        }
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Support bundle privacy");
    expect(result.stdout).toContain("unredacted sensitive value");
  });

  it("blocks private key material in release support bundles", () => {
    const privateKeyBlock = [
      ["-----BEGIN ", "PRIVATE KEY-----"].join(""),
      "not-a-real-key",
      ["-----END ", "PRIVATE KEY-----"].join("")
    ].join("\n");
    writeBundle({
      diagnostics: {
        api: {
          keyBlock: privateKeyBlock
        }
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Support bundle privacy");
    expect(result.stdout).toContain("unredacted sensitive value");
  });

  it("blocks unredacted contact details in release support bundles", () => {
    writeBundle({
      diagnostics: {
        chat: {
          lastOverlayText: "email viewer@example.com phone 090-1234-5678 invite discord.gg/privateRoom"
        }
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Support bundle privacy");
    expect(result.stdout).toContain("unredacted contact pattern");
  });

  it("blocks unredacted protocol-less links in release support bundles", () => {
    writeBundle({
      diagnostics: {
        destination: {
          ingestEndpoint: "rtmps://live.example.com/app"
        },
        chat: {
          lastOverlayText: "shared www.example.org/private and example.tv/show"
        }
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Support bundle privacy");
    expect(result.stdout).toContain("unredacted protocol-less link pattern");
  });

  it("allows retained ingest host fields in release support bundles", () => {
    writeBundle({
      target: {
        host: "a.rtmps.youtube.com"
      },
      profile: {
        androidPublisherMode: "mediacodec",
        destination: {
          platform: "youtube-live",
          protocol: "rtmps",
          host: "a.rtmps.youtube.com"
        }
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Can release: yes");
  });

  it("blocks retained validation runs without physical-device proof", () => {
    writeBundle({
      summary: {
        validationEvidencePhysicalDeviceAndroidPass: false,
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios"),
          manifestRun("android", "svr1-android-emulator", {
            physicalDevice: false,
            physicalDeviceStatus: "fail"
          })
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Physical validation coverage");
    expect(result.stdout).toContain("physical device identity");
  });

  it("blocks avatar-motion claims when retained manifests lack fresh tracking runtime proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { faceTrackingRuntimeFresh: false }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("fresh tracking runtime, ready native face landmarks");
  });

  it("blocks avatar-motion claims when retained manifests lack motion attenuation proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            faceTrackingLandmarkMotionScale: 0,
            faceTrackingFaceControlScale: 0
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("motion/control attenuation-scale proof");
  });

  it("blocks native runtime claims when retained manifests lack native frame proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { nativeRuntimeSentVideoFrames: 0 }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("production video/audio encoder backends");
  });

  it.each([
    ["a current stalled status", { nativeRuntimeContinuityStatus: "video-stalled" }],
    ["a recovered stall incident", { nativeRuntimeVideoStallCount: 1 }],
    ["a nonzero max duration with zero incident counts", { nativeRuntimeMaxVideoStallDurationMs: 5_000 }],
    [
      "missing legacy continuity fields",
      {
        nativeRuntimeContinuityStatus: undefined,
        nativeRuntimeVideoStallCount: undefined,
        nativeRuntimeAudioStallCount: undefined,
        nativeRuntimeMaxVideoStallDurationMs: undefined,
        nativeRuntimeMaxAudioStallDurationMs: undefined
      }
    ]
  ])("blocks claimed native runtime passes with %s", (_label, continuityPatch) => {
    const bundle = createBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", continuityPatch),
          manifestRun("android", "svr1-android")
        ]
      }
    });
    const options = { now: new Date(bundle.generatedAt), maxBundleAgeHours: 24 };

    expect(createDomainCommercialReleaseGate(bundle, options).canRelease).toBe(false);
    expect(createCliCommercialReleaseGate(bundle, options).canRelease).toBe(false);

    writeBundle({ summary: bundle.summary });
    const result = runVerifier();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("claimed native runtime evidence");
  });

  it.each([
    [
      "missing publisher fields",
      {
        nativeRuntimePublisherState: undefined,
        nativeRuntimePublisherPublishGeneration: undefined,
        nativeRuntimeCurrentPublishVideoFrames: undefined,
        nativeRuntimeCurrentPublishAudioFrames: undefined
      }
    ],
    ["reconnecting publisher state", { nativeRuntimePublisherState: "reconnecting" }],
    ["zero publisher generation", { nativeRuntimePublisherPublishGeneration: 0 }],
    ["zero current video frames", { nativeRuntimeCurrentPublishVideoFrames: 0 }],
    ["zero current audio frames", { nativeRuntimeCurrentPublishAudioFrames: 0 }],
    [
      "fractional current publisher counters",
      {
        nativeRuntimePublisherPublishGeneration: 1.5,
        nativeRuntimeCurrentPublishVideoFrames: 120.5,
        nativeRuntimeCurrentPublishAudioFrames: 190.5
      }
    ],
    [
      "malformed current publisher counters",
      {
        nativeRuntimePublisherPublishGeneration: "1",
        nativeRuntimeCurrentPublishVideoFrames: "120",
        nativeRuntimeCurrentPublishAudioFrames: "190"
      }
    ]
  ])("blocks current publisher proof when cumulative sent counters remain positive: %s", (_reason, publisherPatch) => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", publisherPatch),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("current publish generation");
  });

  it.each([
    [
      "missing output proof",
      {
        nativeRuntimeEncoderProbeStatus: undefined,
        nativeRuntimeEncoderProbeActiveEncoderInstancesVerified: undefined,
        nativeRuntimeEncoderProbeVideoEncodedOutputCount: undefined,
        nativeRuntimeEncoderProbeAudioEncodedOutputCount: undefined,
        nativeRuntimeEncoderProbeVideoConfigured: undefined,
        nativeRuntimeEncoderProbeAudioConfigured: undefined,
        nativeRuntimeEncoderProbeVideoWidth: undefined,
        nativeRuntimeEncoderProbeVideoHeight: undefined,
        nativeRuntimeEncoderProbeVideoFps: undefined
      }
    ],
    ["active encoder instances not verified", { nativeRuntimeEncoderProbeActiveEncoderInstancesVerified: false }],
    ["zero video encoded output", { nativeRuntimeEncoderProbeVideoEncodedOutputCount: 0 }],
    ["zero audio encoded output", { nativeRuntimeEncoderProbeAudioEncodedOutputCount: 0 }],
    ["video encoder not configured", { nativeRuntimeEncoderProbeVideoConfigured: false }],
    ["audio encoder not configured", { nativeRuntimeEncoderProbeAudioConfigured: false }],
    [
      "invalid probe backends",
      {
        nativeRuntimeEncoderProbeVideoBackend: "none",
        nativeRuntimeEncoderProbeAudioBackend: "none"
      }
    ],
    [
      "fractional requested output",
      { requestedVideoWidth: 1280.5, requestedVideoHeight: 720.5, requestedVideoFps: 30.5 }
    ],
    [
      "malformed probe output",
      {
        nativeRuntimeEncoderProbeVideoWidth: "1280",
        nativeRuntimeEncoderProbeVideoHeight: "720",
        nativeRuntimeEncoderProbeVideoFps: "30"
      }
    ],
    ["mismatched width", { nativeRuntimeEncoderProbeVideoWidth: 1920 }],
    ["mismatched height", { nativeRuntimeEncoderProbeVideoHeight: 1080 }],
    ["mismatched fps", { nativeRuntimeEncoderProbeVideoFps: 60 }],
    ["unproven exact match", { nativeRuntimeEncoderProbeMatchesRequestedOutput: false }]
  ])("blocks invalid native encoder output proof: %s", (reason, outputPatch) => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", outputPatch),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain(
      reason === "fractional requested output" ? "current destination scope" : "exact native encoder output"
    );
  });

  it("blocks bundles without valid current stream output quality evidence", () => {
    writeBundle({ quality: undefined });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Stream output quality");
  });

  it("blocks retained output proof recorded for a different current quality", () => {
    writeBundle({
      quality: {
        resolution: "1920x1080",
        width: 1920,
        height: 1080,
        fps: 60,
        targetVideoBitrateKbps: 6000,
        targetAudioBitrateKbps: 160,
        estimatedUploadKbps: 7700
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("1920x1080@60");
  });

  it("blocks native runtime claims when retained manifests lack clean A/V timestamp drift proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeAvSyncStatus: "video-leading",
            nativeRuntimeAvSyncSkewMs: 620,
            nativeRuntimeAvSyncMaxAbsSkewMs: 720,
            nativeRuntimeAvSyncIncidentCount: 1,
            nativeRuntimeAvSyncCriticalIncidentCount: 1
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("native runtime proof");
  });

  it("blocks recovered A/V drift spikes and insufficient paired sample density", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeAvSyncStatus: "in-sync",
            nativeRuntimeAvSyncSkewMs: 8,
            nativeRuntimeAvSyncMaxAbsSkewMs: 720,
            nativeRuntimeAvSyncSampleCount: 1,
            nativeRuntimeAvSyncOutOfSyncSampleCount: 2,
            nativeRuntimeAvSyncMaxConsecutiveOutOfSyncSamples: 2
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("native runtime proof");
  });

  it("blocks native runtime claims when retained manifests use non-production encoder backends", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("android", "svr1-android", {
            nativeRuntimeVideoEncoderBackend: "rootencoder",
            nativeRuntimeAudioEncoderBackend: "rootencoder"
          }),
          manifestRun("ios", "svr1-ios")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("production video/audio encoder backends");
  });

  it.each([
    ["an unsupported capture status", { nativeRuntimePlaybackCaptureStatus: "failed" }],
    ["a non-production capture backend", { nativeRuntimePlaybackCaptureBackend: "legacy-mix" }],
    ["less than two seconds of captured audio", { nativeRuntimePlaybackCapturedFrames: 95_999 }],
    ["more than one percent dropped frames", { nativeRuntimePlaybackDroppedFrames: 961 }],
    ["more than five percent delivered-frame underruns", { nativeRuntimePlaybackUnderrunFrames: 4_750 }],
    ["more than 100ms of buffered audio", { nativeRuntimePlaybackBufferedFrames: 4_801 }],
    ["a missing dropped-frame counter", { nativeRuntimePlaybackDroppedFrames: undefined }],
    ["a negative dropped-frame counter", { nativeRuntimePlaybackDroppedFrames: -1 }],
    ["a fractional dropped-frame counter", { nativeRuntimePlaybackDroppedFrames: 0.5 }],
    ["a non-finite sample rate", { nativeRuntimePlaybackCaptureSampleRate: Number.NaN }],
    ["a non-finite captured-frame counter", { nativeRuntimePlaybackCapturedFrames: Number.POSITIVE_INFINITY }]
  ])("blocks Android native runtime claims when playback capture telemetry violates release thresholds: %s", (_reason, patch) => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios"),
          manifestRun("android", "svr1-android", patch)
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Android playback-capture telemetry");
  });

  it.each([
    ["missing microphone proof", { nativeRuntimeMicCaptureRecoveryFailureCount: undefined }],
    ["microphone still recovering", { nativeRuntimeMicCaptureStatus: "recovering", nativeRuntimeMicCaptureSuspended: true }],
    ["microphone recovery failure", { nativeRuntimeMicCaptureRecoveryFailureCount: 1 }],
    [
      "unrecovered microphone interruption",
      { nativeRuntimeMicCaptureLifecycleEventCount: 1, nativeRuntimeMicCaptureInterruptionCount: 1 }
    ],
    [
      "unrecovered playback route change",
      { nativeRuntimePlaybackCaptureLifecycleEventCount: 1, nativeRuntimePlaybackCaptureRouteChangeCount: 1 }
    ],
    ["playback still suspended", { nativeRuntimePlaybackCaptureSuspended: true }],
    ["fractional fallback frames", { nativeRuntimeMicCaptureFallbackFrames: 0.5 }]
  ])("blocks Android native runtime claims with unhealthy capture recovery proof: %s", (_reason, patch) => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios"),
          manifestRun("android", "svr1-android", patch)
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("native runtime proof");
  });

  it.each([
    ["missing microphone count", { nativeRuntimeMicCaptureUnrecoveredEventCount: undefined }],
    ["negative microphone count", { nativeRuntimeMicCaptureUnrecoveredEventCount: -1 }],
    ["fractional microphone count", { nativeRuntimeMicCaptureUnrecoveredEventCount: 0.5 }],
    ["positive microphone count", { nativeRuntimeMicCaptureUnrecoveredEventCount: 1 }],
    [
      "stopped microphone with a positive count",
      { nativeRuntimeMicCaptureStatus: "stopped", nativeRuntimeMicCaptureUnrecoveredEventCount: 1 }
    ],
    ["missing playback count", { nativeRuntimePlaybackCaptureUnrecoveredEventCount: undefined }],
    ["negative playback count", { nativeRuntimePlaybackCaptureUnrecoveredEventCount: -1 }],
    ["fractional playback count", { nativeRuntimePlaybackCaptureUnrecoveredEventCount: 0.5 }],
    ["positive playback count", { nativeRuntimePlaybackCaptureUnrecoveredEventCount: 1 }],
    [
      "stopped playback with a positive count",
      { nativeRuntimePlaybackCaptureStatus: "stopped", nativeRuntimePlaybackCaptureUnrecoveredEventCount: 1 }
    ]
  ])("blocks Android native runtime claims with invalid unrecovered capture events: %s", (_reason, patch) => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios"),
          manifestRun("android", "svr1-android", patch)
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("native runtime proof");
  });

  it("keeps unrecovered capture event counters optional for iOS manifest rows", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeMicCaptureUnrecoveredEventCount: undefined,
            nativeRuntimePlaybackCaptureUnrecoveredEventCount: undefined
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Can release: yes");
  });

  it("accepts Android capture recovery proof after route and interruption recovery", () => {
    const recoveredCaptureProof = {
      nativeRuntimeMicCaptureLifecycleEventCount: 2,
      nativeRuntimeMicCaptureRouteChangeCount: 1,
      nativeRuntimeMicCaptureInterruptionCount: 1,
      nativeRuntimeMicCaptureRecoveryCount: 1,
      nativeRuntimeMicCaptureLastRecoveryReason: "capture-unsilenced",
      nativeRuntimeMicCaptureLastRecoveryAt: 12_345,
      nativeRuntimePlaybackCaptureLifecycleEventCount: 2,
      nativeRuntimePlaybackCaptureRouteChangeCount: 1,
      nativeRuntimePlaybackCaptureInterruptionCount: 1,
      nativeRuntimePlaybackCaptureRecoveryCount: 1,
      nativeRuntimePlaybackCaptureLastRecoveryReason: "route-changed",
      nativeRuntimePlaybackCaptureLastRecoveryAt: 12_346
    };
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios"),
          manifestRun("android", "svr1-android", recoveredCaptureProof)
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Can release: yes");
  });

  it("blocks native runtime claims when retained manifests have rejected live render-graph updates", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeLiveRenderGraphReloadCount: 2,
            nativeRuntimeLiveRenderGraphRejectedUpdateCount: 1
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("live render-graph update proof");
  });

  it("blocks native runtime claims when retained manifests have compositor frame drops", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeDroppedFrameCount: 1
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("zero compositor drops/failures");
  });

  it("blocks native runtime claims when retained manifests show publisher congestion or queued frames", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeCongested: true,
            nativeRuntimeQueuedItems: 0,
            nativeRuntimeCacheSize: 8
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const congestedResult = runVerifier();

    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeCongested: false,
            nativeRuntimeQueuedItems: 3,
            nativeRuntimeCacheSize: 8
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const queuedResult = runVerifier();

    expect(congestedResult.status).toBe(1);
    expect(congestedResult.stdout).toContain("non-congested publisher state");
    expect(queuedResult.status).toBe(1);
    expect(queuedResult.stdout).toContain("empty native publisher queue");
  });

  it("blocks native runtime claims when retained manifests show publisher video or audio drops", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeDroppedVideoFrames: 1,
            nativeRuntimeDroppedAudioFrames: 0
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const videoDropResult = runVerifier();

    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeDroppedVideoFrames: 0,
            nativeRuntimeDroppedAudioFrames: 1
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const audioDropResult = runVerifier();

    expect(videoDropResult.status).toBe(1);
    expect(videoDropResult.stdout).toContain("zero publisher video/audio drops");
    expect(audioDropResult.status).toBe(1);
    expect(audioDropResult.stdout).toContain("zero publisher video/audio drops");
  });

  it("blocks native runtime claims when retained manifests have missing compositor assets", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeStillImageAssetLoadedCount: 0,
            nativeRuntimeStillImageAssetMissingCount: 1
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("loaded, decoded, and composited still-image assets");
  });

  it("blocks native runtime claims when retained manifests lack decoded still-image proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeStillImageAssetCount: 1,
            nativeRuntimeStillImageAssetLoadedCount: 1,
            nativeRuntimeStillImageAssetMissingCount: 0,
            nativeRuntimeStillImageAssetDecodedCount: 0,
            nativeRuntimeStillImageAssetDecodedPixelCount: 0,
            nativeRuntimeStillImageAssetCompositedCount: 0,
            nativeRuntimeStillImageAssetCompositedPixelCount: 0
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("loaded, decoded, and composited still-image assets");
  });

  it("blocks native runtime claims when retained manifests lack composited still-image proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeStillImageAssetCount: 1,
            nativeRuntimeStillImageAssetLoadedCount: 1,
            nativeRuntimeStillImageAssetMissingCount: 0,
            nativeRuntimeStillImageAssetDecodedCount: 1,
            nativeRuntimeStillImageAssetDecodedPixelCount: 921_600,
            nativeRuntimeStillImageAssetCompositedCount: 0,
            nativeRuntimeStillImageAssetCompositedPixelCount: 0
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("loaded, decoded, and composited still-image assets");
  });

  it("blocks iOS native runtime claims when retained manifests lack App Group still-image proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeStillImageAssetAppGroupCount: 0,
            nativeRuntimeStillImageAssetAppGroupLoadedCount: 0,
            nativeRuntimeStillImageAssetAppGroupDecodedCount: 0,
            nativeRuntimeStillImageAssetAppGroupDecodedPixelCount: 0,
            nativeRuntimeStillImageAssetAppGroupCompositedCount: 0,
            nativeRuntimeStillImageAssetAppGroupCompositedPixelCount: 0
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("native publisher/compositor overlay telemetry");
  });

  it("blocks native runtime claims when retained manifests lack applied overlay proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeCompositionAppliedCount: 0,
            nativeRuntimeCompositionSkippedCount: 0,
            nativeRuntimeStillImageAssetCount: 1,
            nativeRuntimeStillImageAssetLoadedCount: 1,
            nativeRuntimeStillImageAssetMissingCount: 0
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("applied/skipped native overlay proof");
  });

  it("blocks native runtime claims when retained manifests only prove still-image overlays", () => {
    writeBundle({
      summary: {
        nativeCompositionNativeOverlayCount: 4,
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeCompositionAppliedCount: 1,
            nativeRuntimeCompositionSkippedCount: 0,
            nativeRuntimeStillImageAssetCount: 1,
            nativeRuntimeStillImageAssetLoadedCount: 1,
            nativeRuntimeStillImageAssetMissingCount: 0,
            nativeRuntimeStillImageAssetDecodedCount: 1,
            nativeRuntimeStillImageAssetDecodedPixelCount: 921_600,
            nativeRuntimeStillImageAssetCompositedCount: 1,
            nativeRuntimeStillImageAssetCompositedPixelCount: 921_600
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("applied/skipped native overlay proof");
  });

  it("blocks native runtime claims when retained manifests omit text, caption, and chat overlay kinds", () => {
    writeBundle({
      summary: {
        nativeCompositionNativeOverlayCount: 4,
        nativeCompositionTextOverlayCount: 2,
        nativeCompositionCaptionOverlayCount: 1,
        nativeCompositionChatOverlayCount: 1,
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeCompositionAppliedCount: 4,
            nativeRuntimeCompositionAppliedKinds: ["image", "image", "pngtuber", "solid"],
            nativeRuntimeCompositionSkippedCount: 0,
            nativeRuntimeStillImageAssetCount: 1,
            nativeRuntimeStillImageAssetLoadedCount: 1,
            nativeRuntimeStillImageAssetMissingCount: 0,
            nativeRuntimeStillImageAssetDecodedCount: 1,
            nativeRuntimeStillImageAssetDecodedPixelCount: 921_600,
            nativeRuntimeStillImageAssetCompositedCount: 1,
            nativeRuntimeStillImageAssetCompositedPixelCount: 921_600
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("applied/skipped native overlay proof");
  });

  it("blocks native runtime claims when retained manifests report subtitle overlays as generic text", () => {
    writeBundle({
      summary: {
        nativeCompositionNativeOverlayCount: 4,
        nativeCompositionTextOverlayCount: 2,
        nativeCompositionCaptionOverlayCount: 1,
        nativeCompositionChatOverlayCount: 1,
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeCompositionAppliedCount: 4,
            nativeRuntimeCompositionAppliedKinds: ["chat", "pngtuber", "text", "text"],
            nativeRuntimeCompositionSkippedCount: 0,
            nativeRuntimeStillImageAssetCount: 1,
            nativeRuntimeStillImageAssetLoadedCount: 1,
            nativeRuntimeStillImageAssetMissingCount: 0,
            nativeRuntimeStillImageAssetDecodedCount: 1,
            nativeRuntimeStillImageAssetDecodedPixelCount: 921_600,
            nativeRuntimeStillImageAssetCompositedCount: 1,
            nativeRuntimeStillImageAssetCompositedPixelCount: 921_600
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("applied/skipped native overlay proof");
  });

  it("blocks native runtime claims when retained VRM manifests lack renderer proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeVrmSourceCount: 1,
            nativeRuntimeVrmPosePayloadCount: 1,
            nativeRuntimeVrmActivePoseCount: 1,
            nativeRuntimeVrmRendererStatus: "unavailable",
            nativeRuntimeVrmModelLoadedCount: 1,
            nativeRuntimeVrmRenderedSourceCount: 0,
            nativeRuntimeVrmRenderMissingCount: 1
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("production VRM renderer/backend/model geometry/texture/pose proof");
  });

  it("blocks native runtime claims when retained VRM manifests use a non-production renderer backend", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeVrmSourceCount: 1,
            nativeRuntimeVrmPosePayloadCount: 1,
            nativeRuntimeVrmActivePoseCount: 1,
            nativeRuntimeVrmMissingPoseCount: 0,
            nativeRuntimeVrmRendererStatus: "ready",
            nativeRuntimeVrmRendererBackend: "native-test",
            nativeRuntimeVrmModelLoadedCount: 1,
            nativeRuntimeVrmHumanoidBoneCount: 55,
            nativeRuntimeVrmExpressionCount: 8,
            nativeRuntimeVrmMeshPrimitiveCount: 4,
            nativeRuntimeVrmSkinnedMeshPrimitiveCount: 4,
            nativeRuntimeVrmSkinJointCount: 55,
            nativeRuntimeVrmPositionAccessorCount: 4,
            nativeRuntimeVrmVertexCount: 12_480,
            nativeRuntimeVrmBoundsAccessorCount: 4,
            nativeRuntimeVrmSkinningAttributePrimitiveCount: 4,
            nativeRuntimeVrmTrianglePrimitiveCount: 4,
            nativeRuntimeVrmUnsupportedPrimitiveModeCount: 0,
            nativeRuntimeVrmTexcoordAccessorCount: 4,
            nativeRuntimeVrmMaterialCount: 3,
            nativeRuntimeVrmTextureCount: 3,
            nativeRuntimeVrmImageCount: 3,
            nativeRuntimeVrmUnsupportedImageMimeCount: 0,
            nativeRuntimeVrmPoseBoneUnsupportedCount: 0,
            nativeRuntimeVrmPoseExpressionUnsupportedCount: 0,
            nativeRuntimeVrmRenderedSourceCount: 1,
            nativeRuntimeVrmRenderMissingCount: 0,
            nativeRuntimeVrmRenderFailureCount: 0
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("production VRM renderer/backend/model geometry/texture/pose proof");
  });

  it("blocks native runtime claims when retained VRM manifests lack model geometry or texture proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeVrmSourceCount: 1,
            nativeRuntimeVrmPosePayloadCount: 1,
            nativeRuntimeVrmActivePoseCount: 1,
            nativeRuntimeVrmMissingPoseCount: 0,
            nativeRuntimeVrmRendererStatus: "ready",
            nativeRuntimeVrmRendererBackend: "metal",
            nativeRuntimeVrmModelLoadedCount: 1,
            nativeRuntimeVrmHumanoidBoneCount: 55,
            nativeRuntimeVrmExpressionCount: 8,
            nativeRuntimeVrmMeshPrimitiveCount: 4,
            nativeRuntimeVrmSkinnedMeshPrimitiveCount: 4,
            nativeRuntimeVrmSkinJointCount: 55,
            nativeRuntimeVrmPositionAccessorCount: 4,
            nativeRuntimeVrmVertexCount: 12_480,
            nativeRuntimeVrmBoundsAccessorCount: 0,
            nativeRuntimeVrmSkinningAttributePrimitiveCount: 4,
            nativeRuntimeVrmTrianglePrimitiveCount: 4,
            nativeRuntimeVrmUnsupportedPrimitiveModeCount: 0,
            nativeRuntimeVrmTexcoordAccessorCount: 0,
            nativeRuntimeVrmMaterialCount: 0,
            nativeRuntimeVrmTextureCount: 0,
            nativeRuntimeVrmImageCount: 3,
            nativeRuntimeVrmUnsupportedImageMimeCount: 0,
            nativeRuntimeVrmPoseBoneUnsupportedCount: 0,
            nativeRuntimeVrmPoseExpressionUnsupportedCount: 0,
            nativeRuntimeVrmRenderedSourceCount: 1,
            nativeRuntimeVrmRenderMissingCount: 0,
            nativeRuntimeVrmRenderFailureCount: 0
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("production VRM renderer/backend/model geometry/texture/pose proof");
  });

  it("blocks monitor-hold claims when retained manifests lack stable duration proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { monitorHoldDurationSeconds: 1799 }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("stable duration, sample count");
    expect(result.stdout).toContain("1800s / 180 samples");
  });

  it("blocks monitor-hold claims at 179 retained samples", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { monitorHoldSampleCount: 179 }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("stable duration, sample count");
  });

  it("blocks monitor-hold claims when retained manifests lack bitrate or FPS telemetry proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            monitorHoldAverageBitrateKbps: 0,
            monitorHoldMinimumBitrateKbps: 0,
            monitorHoldAverageFps: 0,
            monitorHoldMinimumFps: 0
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("positive bitrate/FPS telemetry");
  });

  it("uses the latest eligible platform row for monitor-hold manifest proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunCount: 3,
        validationEvidenceEligibleRunCount: 3,
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios-older", { createdAt: "2026-06-23T09:00:00.000Z" }),
          manifestRun("ios", "svr1-ios-latest", {
            createdAt: "2026-06-23T10:00:00.000Z",
            monitorHoldDurationSeconds: 1799
          }),
          manifestRun("android", "svr1-android", { createdAt: "2026-06-23T10:00:00.000Z" })
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("stable duration, sample count");
  });

  it("blocks manifest count mismatches", () => {
    writeBundle({
      summary: {
        validationEvidenceRunCount: 2,
        validationEvidenceEligibleRunCount: 3,
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios-older", { createdAt: "2026-06-23T09:00:00.000Z", eligible: false, fresh: false }),
          manifestRun("ios", "svr1-ios-latest"),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("[FAIL] Validation evidence manifest");
    expect(result.stdout).toContain("Manifest has 3 run(s), but the summary reports 2.");
    expect(result.stdout).toContain("Can release: no");
    expect(result.stdout).not.toContain("release warning");
  });

  it("blocks retained stale runs hidden by summary count tampering", () => {
    writeBundle({
      summary: {
        validationEvidenceRunCount: 3,
        validationEvidenceEligibleRunCount: 2,
        validationEvidenceStaleRunCount: 0,
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios"),
          manifestRun("android", "svr1-android"),
          manifestRun("ios", "svr1-ios-stale", { eligible: false, fresh: false })
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("[FAIL] Validation evidence manifest");
    expect(result.stdout).toContain("stale run count summary=0 manifest=1");
    expect(result.stdout).toContain("Can release: no");
  });

  it("blocks retained manifest runs dated after support bundle generation", () => {
    const generatedAt = new Date(Date.now() - 120_000).toISOString();
    writeBundle({
      generatedAt,
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { createdAt: new Date(Date.now() - 60_000).toISOString() }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("[FAIL] Validation evidence manifest");
    expect(result.stdout).toContain("manifest run(s) are dated after support bundle generatedAt");
    expect(result.stdout).toContain("Can release: no");
  });

  it("blocks retained manifest runs dated after the verifier time", () => {
    const generatedAt = new Date().toISOString();
    writeBundle({
      generatedAt,
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { createdAt: new Date(Date.now() + 60_000).toISOString() }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("[FAIL] Validation evidence manifest");
    expect(result.stdout).toContain("manifest run(s) are dated after the verifier time");
    expect(result.stdout).toContain("Can release: no");
  });

  it("blocks validation build claims not backed by latest manifest rows", () => {
    writeBundle({
      summary: {
        validationEvidenceConsistentAppBuild: "rc-1",
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { appBuild: "rc-2" }),
          manifestRun("android", "svr1-android", { appBuild: "rc-2" })
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("[FAIL] Validation evidence manifest");
    expect(result.stdout).toContain("summary build rc-1 is not backed");
    expect(result.stdout).toContain("Can release: no");
  });

  it("blocks stale retained validation runs", () => {
    writeBundle({
      summary: {
        validationEvidenceRunCount: 3,
        validationEvidenceEligibleRunCount: 2,
        validationEvidenceStaleRunCount: 1,
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios"),
          manifestRun("android", "svr1-android"),
          manifestRun("ios", "svr1-ios-stale", { eligible: false, fresh: false })
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("[FAIL] Physical validation evidence");
    expect(result.stdout).toContain("1 stale retained validation run(s) remain in the bundle.");
    expect(result.stdout).toContain("Can release: no");
    expect(result.stdout).not.toContain("release warning");
  });

  it("keeps monitor-hold manifest failures blocking when manifest count mismatches are present", () => {
    writeBundle({
      summary: {
        validationEvidenceRunCount: 2,
        validationEvidenceEligibleRunCount: 3,
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios-older", { createdAt: "2026-06-23T09:00:00.000Z" }),
          manifestRun("ios", "svr1-ios-latest", {
            createdAt: "2026-06-23T10:00:00.000Z",
            monitorHoldDurationSeconds: 59
          }),
          manifestRun("android", "svr1-android", { createdAt: "2026-06-23T10:00:00.000Z" })
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Can release: no");
    expect(result.stdout).toContain("stable duration, sample count");
    expect(result.stdout).not.toContain("release warning");
  });

  it("blocks monitor-hold claims when retained manifests keep drops or reconnects", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            monitorHoldDroppedFrameIncrease: 1,
            monitorHoldObservedReconnectAttempts: 1
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("zero dropped frames, and zero reconnects");
  });

  it.each(
    (() => {
      const fields = [
        "audioMicExpected",
        "audioMicActivityStatus",
        "audioMicActivitySource",
        "audioMicActivityObservationCount",
        "audioMicActivityPeakLevel",
        "audioMicActivityActivePercent",
        "audioMicActivitySessionId",
        "audioMicActivityObservedAt",
        "audioMicActivitySessionStartedAt",
        "audioMicActivitySessionEndedAt",
        "audioMicActivityFreshAtEnd"
      ];
      const cases = [
        { label: "ready active proof", expectedReady: true, mutate: () => undefined },
        ...fields.map((field) => ({
          label: `missing ${field}`,
          expectedReady: false,
          mutate: (run) => {
            delete run[field];
          }
        })),
        {
          label: "two observations",
          expectedReady: false,
          mutate: (run) => Object.assign(run, { audioMicActivityObservationCount: 2 })
        },
        {
          label: "low peak",
          expectedReady: false,
          mutate: (run) => Object.assign(run, { audioMicActivityPeakLevel: 0.079 })
        },
        {
          label: "low active percent",
          expectedReady: false,
          mutate: (run) => Object.assign(run, { audioMicActivityActivePercent: 14 })
        },
        {
          label: "fractional observation count",
          expectedReady: false,
          mutate: (run) => Object.assign(run, { audioMicActivityObservationCount: 3.5 })
        },
        {
          label: "unsafe observation count",
          expectedReady: false,
          mutate: (run) => Object.assign(run, { audioMicActivityObservationCount: Number.MAX_SAFE_INTEGER + 1 })
        },
        {
          label: "fractional active percent",
          expectedReady: false,
          mutate: (run) => Object.assign(run, { audioMicActivityActivePercent: 15.5 })
        },
        {
          label: "mismatched mic proof session",
          expectedReady: false,
          mutate: (run) => Object.assign(run, { audioMicActivitySessionId: "previous-session" })
        },
        {
          label: "padded mic proof session",
          expectedReady: false,
          mutate: (run) => Object.assign(run, { audioMicActivitySessionId: ` ${run.nativeRuntimeSessionId}` })
        },
        {
          label: "matching padded mic and native sessions",
          expectedReady: false,
          mutate: (run) => {
            const paddedSessionId = ` ${run.nativeRuntimeSessionId}`;
            Object.assign(run, {
              audioMicActivitySessionId: paddedSessionId,
              nativeRuntimeSessionId: paddedSessionId
            });
          }
        },
        {
          label: "matching padded mic and native session timestamps",
          expectedReady: false,
          mutate: (run) => {
            const paddedStartedAt = ` ${run.nativeRuntimeSessionStartedAt}`;
            const paddedEndedAt = `${run.nativeRuntimeSessionEndedAt} `;
            Object.assign(run, {
              audioMicActivityObservedAt: paddedEndedAt,
              audioMicActivitySessionStartedAt: paddedStartedAt,
              audioMicActivitySessionEndedAt: paddedEndedAt,
              nativeRuntimeSessionStartedAt: paddedStartedAt,
              nativeRuntimeSessionEndedAt: paddedEndedAt
            });
          }
        },
        {
          label: "stale prior-session mic proof with next-start quality evidence",
          expectedReady: false,
          mutate: (run) =>
            Object.assign(run, {
              audioMicActivityObservedAt: "2025-06-23T10:59:59.000Z",
              audioMicActivitySessionStartedAt: "2025-06-23T10:58:00.000Z",
              audioMicActivitySessionEndedAt: "2025-06-23T11:00:00.000Z",
              nativeRuntimeSessionStartedAt: "2025-06-23T10:58:00.000Z",
              nativeRuntimeSessionEndedAt: "2025-06-23T11:00:00.000Z",
              qualityAutomationLiveUpdateCount: 0,
              qualityAutomationNextTargetCount: 1
            })
        },
        {
          label: "string activity numbers",
          expectedReady: false,
          mutate: (run) =>
            Object.assign(run, {
              audioMicActivityObservationCount: "3",
              audioMicActivityPeakLevel: "0.2",
              audioMicActivityActivePercent: "100"
            })
        },
        {
          label: "non-finite peak",
          expectedReady: false,
          mutate: (run) => Object.assign(run, { audioMicActivityPeakLevel: Number.POSITIVE_INFINITY })
        },
        {
          label: "peak above one",
          expectedReady: false,
          mutate: (run) => Object.assign(run, { audioMicActivityPeakLevel: 1.01 })
        },
        {
          label: "active percent above one hundred",
          expectedReady: false,
          mutate: (run) => Object.assign(run, { audioMicActivityActivePercent: 101 })
        },
        {
          label: "negative monitor latency",
          expectedReady: false,
          mutate: (run) => Object.assign(run, { audioMonitorLatencyMs: -1 })
        },
        {
          label: "intentional mute",
          expectedReady: true,
          mutate: (run) =>
            Object.assign(run, {
              audioMicExpected: false,
              audioMicActivityStatus: "not-required",
              audioMicActivitySource: "none",
              audioMicActivityObservationCount: 0,
              audioMicActivityPeakLevel: 0,
              audioMicActivityActivePercent: 0,
              audioMicActivityObservedAt: null
            })
        },
        {
          label: "intentional mute with incorrect status",
          expectedReady: false,
          mutate: (run) =>
            Object.assign(run, {
              audioMicExpected: false,
              audioMicActivityStatus: "pass",
              audioMicActivitySource: "none",
              audioMicActivityObservationCount: 0,
              audioMicActivityPeakLevel: 0,
              audioMicActivityActivePercent: 0,
              audioMicActivityObservedAt: null
            })
        },
        {
          label: "intentional mute with missing source",
          expectedReady: false,
          mutate: (run) => {
            Object.assign(run, {
              audioMicExpected: false,
              audioMicActivityStatus: "not-required",
              audioMicActivityObservationCount: 0,
              audioMicActivityPeakLevel: 0,
              audioMicActivityActivePercent: 0,
              audioMicActivityObservedAt: null
            });
            delete run.audioMicActivitySource;
          }
        },
        {
          label: "intentional mute with retained observations",
          expectedReady: false,
          mutate: (run) =>
            Object.assign(run, {
              audioMicExpected: false,
              audioMicActivityStatus: "not-required",
              audioMicActivitySource: "none",
              audioMicActivityObservationCount: 1,
              audioMicActivityPeakLevel: 0,
              audioMicActivityActivePercent: 0,
              audioMicActivityObservedAt: null
            })
        }
      ];
      return ["ios", "android"].flatMap((devicePlatform) =>
        cases.map((testCase) => ({ devicePlatform, ...testCase }))
      );
    })()
  )("$devicePlatform $label", ({ devicePlatform, expectedReady, mutate }) => {
    const generatedAt = "2026-06-23T12:00:00.000Z";
    const now = new Date(generatedAt);
    const bundle = createBundle({ generatedAt });
    const run = bundle.summary.validationEvidenceRunManifest.find(
      (candidate) => candidate.devicePlatform === devicePlatform
    );
    expect(run).toBeDefined();
    mutate(run);

    const cliGate = createCliCommercialReleaseGate(bundle, { now, maxBundleAgeHours: 24 });
    const domainGate = createDomainCommercialReleaseGate(bundle, { now, maxBundleAgeHours: 24 });
    const issueCodes = cliGate.issues.map((issue) => issue.code);

    expect(cliGate.issues).toEqual(domainGate.issues);
    expect(cliGate.status).toBe(domainGate.status);
    expect(cliGate.status).toBe(expectedReady ? "ready" : "blocked");
    expect(issueCodes.includes("validation-evidence-manifest-audio-monitor")).toBe(!expectedReady);
    expect(issueCodes.includes("validation-evidence-manifest-integrity")).toBe(!expectedReady);
  });

  it("blocks audio claims when retained manifests lack native monitor write proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { audioNativeMonitorWrittenFrames: 0 }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("native monitor write/drop proof");
  });

  it("blocks audio claims when retained manifests keep monitor drops or miss headphone proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            audioNativeMonitorHeadphonesConnected: false,
            audioNativeMonitorDroppedFrames: 1
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("headphone route proof");
  });

  it.each([
    ["stopped", { audioNativeMonitorRunning: false }],
    ["suspended", { audioMonitorSuspended: true }],
    ["recovery failure", { audioMonitorRecoveryFailureCount: 1 }]
  ])("blocks audio claims when the native monitor is %s", (_label, monitorPatch) => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", monitorPatch),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("running, unsuspended native monitor");
    expect(result.stdout).toContain("zero monitor recovery failures");
  });

  it("blocks audio claims when monitor proof is not routed to headphones", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            audioMonitorHeadphonesOnly: false,
            audioOutputRoute: "speaker",
            audioNativeMonitorRoute: "speaker",
            audioNativeMonitorRouteMatchesOutput: true,
            audioNativeMonitorHeadphonesConnected: false
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("headphone route proof");
  });

  it("blocks audio claims when Bluetooth monitor evidence lacks tuning review", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            audioBluetoothRoute: true,
            audioBluetoothTuningReviewed: false
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("mic/headphone evidence");
  });

  it("blocks audio claims when retained monitor latency lacks a measurement source", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            audioMonitorLatencySource: ""
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("latency source");
  });

  it("blocks Bluetooth audio claims when retained tuning note is missing", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            audioBluetoothRoute: true,
            audioBluetoothTuningReviewed: true,
            audioMonitorTuningNote: ""
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Bluetooth tuning notes");
  });

  it("blocks audio claims when retained monitor latency exceeds the route budget", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            audioMonitorLatencyMs: 260,
            audioMonitorLatencyBudgetMs: 180
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("latency source/budget");
  });

  it("blocks avatar-motion claims when retained manifests keep still-image rig issues", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { faceTrackingRigIssueCount: 1 }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("ready high-fidelity PNGTuber rig plus semantic/eye-mouth/horizontal-anchor segment proof");
  });

  it("blocks avatar-motion claims when retained manifests keep low still-image rig quality", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            faceTrackingRigQualityScore: 72,
            faceTrackingRigQualityGrade: "review"
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("ready high-fidelity PNGTuber rig plus semantic/eye-mouth/horizontal-anchor segment proof");
  });

  it("blocks avatar-motion claims when retained manifests keep low still-image high-fidelity rig proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            faceTrackingRigHighFidelityScore: 72,
            faceTrackingRigHighFidelityGrade: "review"
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("ready high-fidelity PNGTuber rig plus semantic/eye-mouth/horizontal-anchor segment proof");
  });

  it("blocks avatar-motion claims when retained manifests keep low semantic segment proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            faceTrackingRigSemanticSegmentScore: 72
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("semantic/eye-mouth/horizontal-anchor segment proof");
  });

  it("blocks avatar-motion claims when retained manifests keep low eye-mouth segment proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            faceTrackingRigEyeMouthSegmentScore: 72
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("semantic/eye-mouth/horizontal-anchor segment proof");
  });

  it("blocks avatar-motion claims when retained manifests keep low horizontal anchor proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            faceTrackingRigHorizontalAnchorScore: 72
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("semantic/eye-mouth/horizontal-anchor segment proof");
  });

  it("blocks avatar-motion claims when retained manifests omit still-image rig quality proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          withoutRigQuality(manifestRun("ios", "svr1-ios")),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("ready high-fidelity PNGTuber rig plus semantic/eye-mouth/horizontal-anchor segment proof");
  });

  it("blocks chat readout claims when retained manifests have no spoken chat success", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { chatReadoutSpokenMessageCount: 0 }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("connected platform chat label/message proof, enabled reader, spoken-message success");
  });

  it("blocks chat readout claims when retained manifests lack connected platform chat proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { chatReadoutConnectionPhase: "idle" }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("connected platform chat label/message proof, enabled reader, spoken-message success");
  });

  it("blocks chat readout claims when retained manifests lack connection message proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { chatReadoutConnectionMessage: "" }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("connected platform chat label/message proof, enabled reader, spoken-message success");
  });

  it("blocks chat readout summary counters that do not match retained manifest rows", () => {
    writeBundle({
      summary: {
        validationEvidenceRunCount: 3,
        validationEvidenceEligibleRunCount: 3,
        validationEvidenceChatReadoutRunCount: 3,
        validationEvidenceChatReadoutReadyCount: 3,
        validationEvidenceChatReadoutWarningCount: 0,
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios"),
          manifestRun("android", "svr1-android"),
          manifestRun("ios", "svr1-ios-chat-warn", {
            createdAt: "2026-06-23T10:00:00.000Z",
            result: "warn",
            chatReadoutStatus: "warn",
            chatReadoutConnectionMessage: ""
          })
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("chat readout ready count summary=3 manifest=2");
  });

  it("blocks chat readout claims when retained manifests keep speech failures", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { chatReadoutSpeechFailureCount: 1 }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("connected platform chat label/message proof, enabled reader, spoken-message success");
  });

  it("blocks retained manifests without controlled weak-network quality automation proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            qualityAutomationLiveUpdateCount: 0,
            qualityAutomationNextTargetCount: 0
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("controlled weak-network quality automation evidence for iOS");
  });

  it("blocks live quality automation claims without successful native bitrate application proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeBitrateAdaptationStatus: "failed",
            nativeRuntimeLiveVideoBitrateUpdateCount: 0,
            nativeRuntimeLiveVideoBitrateUpdateFailureCount: 1
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("controlled weak-network quality automation evidence for iOS");
  });

  it("blocks live quality automation claims without native controller ownership and an automatic reduction", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeControlOwner: "none",
            nativeRuntimeAutomaticReductionCount: 0
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("controlled weak-network quality automation evidence for iOS");
  });

  it("blocks next-start-only evidence when a required v59 counter is missing", () => {
    const nextStartOnly = {
      qualityAutomationLiveUpdateCount: undefined,
      qualityAutomationNextTargetCount: 1,
      nativeRuntimeBitrateAdaptationStatus: null,
      nativeRuntimeControlOwner: "none",
      nativeRuntimeAutomaticReductionCount: 0,
      nativeRuntimeAutomaticRestorationCount: 0,
      nativeRuntimeInitialVideoBitrateKbps: 0,
      nativeRuntimeRequestedVideoBitrateKbps: 0,
      nativeRuntimeAppliedVideoBitrateKbps: 0,
      nativeRuntimeMinimumAppliedVideoBitrateKbps: 0,
      nativeRuntimeLiveVideoBitrateUpdateCount: 0,
      nativeRuntimeLiveVideoBitrateUpdateFailureCount: 0,
      nativeRuntimeLastVideoBitrateUpdateAt: ""
    };
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", nextStartOnly),
          manifestRun("android", "svr1-android", nextStartOnly)
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("controlled weak-network quality automation evidence for iOS and Android");
  });

  it.each([
    ["negative", -1],
    ["fractional", 0.5]
  ])("blocks %s quality automation counters", (_label, invalidCount) => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { qualityAutomationLiveUpdateCount: invalidCount }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("controlled weak-network quality automation evidence for iOS");
  });

  it("blocks native adaptive bitrate timestamps copied from an older session", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeLastDecisionAt: "2026-06-23T10:00:00.000Z",
            nativeRuntimeLastVideoBitrateUpdateAt: "2026-06-23T10:00:01.000Z"
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("controlled weak-network quality automation evidence for iOS");
  });

  it("blocks live native adaptive bitrate proof without retained session identity", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { nativeRuntimeSessionId: null }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("controlled weak-network quality automation evidence for iOS");
  });

  it("blocks old adaptive decisions even when they fall inside a long retained session", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            nativeRuntimeSessionStartedAt: "2026-06-23T09:00:00.000Z",
            nativeRuntimeSessionEndedAt: "2026-06-23T11:00:00.000Z",
            nativeRuntimeLastDecisionAt: "2026-06-23T09:30:00.000Z",
            nativeRuntimeLastVideoBitrateUpdateAt: "2026-06-23T09:30:01.000Z"
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("controlled weak-network quality automation evidence for iOS");
  });

  it("blocks quality automation proof retained under a normal network profile", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { networkProfile: "private test" }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("controlled weak-network quality automation evidence for iOS");
  });

  it("blocks platform dashboard claims when retained manifests lack destination identity proof", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { platformPublishingYoutubeHasBroadcastId: false }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("YouTube identity/state/privacy/bound-stream proof");
  });

  it("blocks YouTube platform dashboard claims when retained privacy proof mismatches the profile", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { platformPublishingYoutubeBroadcastPrivacyStatus: "private" }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("YouTube identity/state/privacy/bound-stream proof");
  });

  it("blocks YouTube platform dashboard claims when retained bound-stream proof mismatches the profile", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { platformPublishingYoutubeBoundStreamId: "other-stream" }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("YouTube identity/state/privacy/bound-stream proof");
  });

  it("blocks Twitch platform dashboard claims when retained manifests lack channel metadata proof", () => {
    writeBundle({
      profile: {
        androidPublisherMode: "mediacodec",
        destination: {
          platform: "twitch",
          protocol: "rtmps"
        }
      },
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            targetPlatform: "Twitch",
            platformPublishingPlatform: "twitch",
            platformPublishingTwitchLiveStatus: "live",
            platformPublishingTwitchStartedAt: "2026-06-23T10:58:00.000Z",
            platformPublishingTwitchHasCategoryId: true,
            platformPublishingTwitchViewerCount: 1
          }),
          manifestRun("android", "svr1-android", {
            targetPlatform: "Twitch",
            platformPublishingPlatform: "twitch",
            platformPublishingTwitchLiveStatus: "live",
            platformPublishingTwitchStartedAt: "2026-06-23T10:58:00.000Z",
            platformPublishingTwitchHasCategoryId: true,
            platformPublishingTwitchViewerCount: 1
          })
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Twitch dashboard status and Twitch title/category/language metadata");
  });

  it("blocks Twitch platform dashboard claims when retained channel metadata does not match the profile", () => {
    writeBundle({
      profile: {
        androidPublisherMode: "mediacodec",
        destination: {
          platform: "twitch",
          protocol: "rtmps"
        },
        platformPublishing: {
          privacyStatus: "public",
          youtubeBroadcastBoundStreamId: "stream-1",
          twitchCategory: "Just Chatting",
          twitchCategoryId: "509658",
          twitchLanguage: "ja"
        }
      },
      summary: {
        publicLaunchLastConfirmationMessage:
          "Twitch launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: Twitch Auto, category Just Chatting, category ID selected, channel status offline. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready.",
        platformPublishingFreshnessSummary: "Twitch dashboard status was checked 1 minutes ago.",
        validationEvidenceRunManifest: [
          twitchManifestRun("ios", "svr1-ios", {
            platformPublishingTwitchChannelCategoryId: "509660",
            platformPublishingTwitchChannelCategory: "Music"
          }),
          twitchManifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Twitch dashboard status and Twitch title/category/language metadata");
  });

  it("blocks Twitch platform dashboard claims when retained channel title length does not match the profile", () => {
    writeBundle({
      profile: {
        androidPublisherMode: "mediacodec",
        destination: {
          platform: "twitch",
          protocol: "rtmps"
        },
        platformPublishing: {
          privacyStatus: "public",
          youtubeBroadcastBoundStreamId: "stream-1",
          titleLength: "Release rehearsal".length,
          twitchCategory: "Just Chatting",
          twitchCategoryId: "509658",
          twitchLanguage: "ja"
        }
      },
      summary: {
        publicLaunchLastConfirmationMessage:
          "Twitch launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: Twitch Auto, category Just Chatting, category ID selected, channel status offline. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready.",
        platformPublishingFreshnessSummary: "Twitch dashboard status was checked 1 minutes ago.",
        validationEvidenceRunManifest: [
          twitchManifestRun("ios", "svr1-ios", {
            platformPublishingTwitchChannelTitle: "Different title"
          }),
          twitchManifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Twitch dashboard status and Twitch title/category/language metadata");
  });

  it("blocks Twitch platform dashboard claims when retained viewer count is invalid", () => {
    writeBundle({
      profile: {
        androidPublisherMode: "mediacodec",
        destination: {
          platform: "twitch",
          protocol: "rtmps"
        },
        platformPublishing: {
          privacyStatus: "public",
          youtubeBroadcastBoundStreamId: "stream-1",
          titleLength: "Release rehearsal".length,
          twitchCategory: "Just Chatting",
          twitchCategoryId: "509658",
          twitchLanguage: "ja"
        }
      },
      summary: {
        publicLaunchLastConfirmationMessage:
          "Twitch launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: Twitch Auto, category Just Chatting, category ID selected, channel status offline. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready.",
        platformPublishingFreshnessSummary: "Twitch dashboard status was checked 1 minutes ago.",
        validationEvidenceRunManifest: [
          twitchManifestRun("ios", "svr1-ios", {
            platformPublishingTwitchViewerCount: -1
          }),
          twitchManifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Twitch dashboard status and Twitch title/category/language metadata");
  });

  it("blocks support bundles that still select the RootEncoder compatibility publisher", () => {
    writeBundle({
      profile: {
        androidPublisherMode: "rootencoder",
        destination: {
          platform: "youtube-live",
          protocol: "rtmps"
        }
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Android publisher mode");
    expect(result.stdout).toContain("rootencoder");
  });

  it("blocks support bundles whose Android validation manifest used the RootEncoder compatibility publisher", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios"),
          manifestRun("android", "svr1-android", { androidPublisherMode: "rootencoder" })
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Android validation manifest row");
    expect(result.stdout).toContain("rootencoder");
  });

  it("blocks platform dashboard claims when retained manifests keep unhealthy destination state", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { platformPublishingYoutubeHealthIssueCount: 1 }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("fresh checked-at proof");
  });

  it("blocks platform dashboard claims when retained manifests keep stale freshness age", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { platformPublishingFreshnessAgeMinutes: 11 }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("fresh checked-at proof");
  });

  it("blocks platform dashboard claims when retained observed dashboard age is inconsistent", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { platformPublishingObservedAgeMinutes: 6 }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("fresh checked-at proof");
  });

  it("blocks fresh platform publishing evidence without checked-at timestamp proof", () => {
    writeBundle({
      summary: {
        platformPublishingFreshnessStatus: "fresh",
        platformPublishingFreshnessCheckedAt: "",
        platformPublishingFreshnessAgeMinutes: 1,
        platformPublishingFreshnessSummary: "YouTube dashboard status was checked 1 minutes ago.",
        platformPublishingFreshnessRecommendation: "Refresh YouTube status within 10 minutes of release approval."
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Platform publishing freshness");
  });

  it("blocks fresh platform publishing evidence checked after the verifier time", () => {
    const generatedAt = new Date().toISOString();
    writeBundle({
      generatedAt,
      summary: {
        platformPublishingFreshnessStatus: "fresh",
        platformPublishingFreshnessCheckedAt: new Date(Date.now() + 60_000).toISOString(),
        platformPublishingFreshnessAgeMinutes: 0,
        platformPublishingFreshnessSummary: "YouTube dashboard status was checked 0 minutes ago.",
        platformPublishingFreshnessRecommendation: "Refresh YouTube status within 10 minutes of release approval."
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Platform publishing freshness");
  });

  it("blocks first-party platform dashboard manifests marked not-applicable", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            platformPublishingFreshnessStatus: "not-applicable",
            platformPublishingFreshnessAgeMinutes: null,
            platformPublishingCheckedAt: ""
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("fresh checked-at proof");
  });

  it("blocks same-run platform ingest claims when retained manifests lack native send proof", () => {
    writeBundle({
      summary: {
        validationEvidenceNativeRuntimeIosPass: false,
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { nativeRuntimeSentVideoFrames: 0 }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("same-run native send telemetry");
  });

  it("blocks same-run platform ingest claims when Android compositor proof is missing", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios"),
          manifestRun("android", "svr1-android", { nativeRuntimeCompositorBackend: "none" })
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("native publisher/compositor overlay telemetry");
  });

  it("blocks platform dashboard claims when dashboard timing does not match the retained run", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", {
            platformPublishingCheckedAt: "2026-06-23T10:30:00.000Z",
            platformPublishingFreshnessAgeMinutes: 1
          }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("fresh checked-at proof");
  });

  it("blocks platform dashboard claims before same-run ingest when retained observed dashboard age is inconsistent", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { platformPublishingObservedAgeMinutes: 7 }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("fresh checked-at proof");
  });

  it("blocks release when the launch rehearsal is not ready", () => {
    writeBundle({
      summary: {
        rehearsalStatus: "needs-run",
        rehearsalCanPromoteToPublic: false,
        rehearsalSummary: "Rehearsal still needs 2 checks.",
        rehearsalPrimaryAction: "Start a private rehearsal stream.",
        rehearsalPendingCount: 2
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Launch rehearsal");
    expect(result.stdout).toContain("Rehearsal still needs 2 checks.");
  });

  it("blocks release when a ready launch rehearsal carries a low score", () => {
    writeBundle({
      summary: {
        rehearsalScore: 82,
        rehearsalGrade: "C",
        rehearsalWeakAreaCount: 1
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Launch rehearsal");
    expect(result.stdout).toContain("Launch rehearsal score is 82/100 grade C.");
  });


  it("blocks manifest rows marked in-scope for another destination", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { targetPlatform: "Twitch" }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("current destination scope YouTube Live/RTMPS");
  });

  it("blocks manifest rows marked in-scope for another RTMP transport", () => {
    writeBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun("ios", "svr1-ios", { transport: "rtmp" }),
          manifestRun("android", "svr1-android")
        ]
      }
    });

    const result = runVerifier();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("current destination scope YouTube Live/RTMPS");
  });

  it("rejects symlinked support bundles before reading linked targets", () => {
    const outsideBundlePath = `${fixtureRoot}/outside-support-bundle.json`;
    mkdirSync(dirname(fixturePath), { recursive: true });
    writeFileSync(outsideBundlePath, JSON.stringify(createBundle(), null, 2));
    symlinkSync(resolve(outsideBundlePath), fixturePath);

    const result = runVerifier();

    expect(result.status).toBe(2);
    expect(result.stderr).toContain(`Support bundle must not be a symbolic link: ${fixturePath}`);
    expect(result.stdout).not.toContain("Can release: yes");
  });

  it("rejects dangling symlinked support bundles", () => {
    const missingBundlePath = `${fixtureRoot}/missing-support-bundle.json`;
    mkdirSync(dirname(fixturePath), { recursive: true });
    symlinkSync(resolve(missingBundlePath), fixturePath);

    const result = runVerifier();

    expect(result.status).toBe(2);
    expect(result.stderr).toContain(`Support bundle must not be a symbolic link: ${fixturePath}`);
  });

  it("rejects support bundles under symlinked workspace parents", () => {
    const realParent = `${fixtureRoot}/real-parent`;
    const linkParent = `${fixtureRoot}/link-parent`;
    const linkedBundlePath = `${linkParent}/support-bundle.json`;
    mkdirSync(realParent, { recursive: true });
    writeFileSync(`${realParent}/support-bundle.json`, JSON.stringify(createBundle(), null, 2));
    symlinkSync(resolve(realParent), linkParent, "dir");

    const result = runVerifier(linkedBundlePath);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain(`Support bundle path parent must not be a symbolic link: ${linkParent}`);
    expect(result.stdout).not.toContain("Can release: yes");
  });

  it("rejects support bundle paths that point to directories", () => {
    mkdirSync(fixturePath, { recursive: true });

    const result = runVerifier();

    expect(result.status).toBe(2);
    expect(result.stderr).toContain(`Support bundle must point to a file: ${fixturePath}`);
  });
});

const runVerifier = (path = fixturePath) =>
  spawnSync(process.execPath, ["scripts/verify-commercial-release-bundle.mjs", path, "--max-age-hours=24"], {
    encoding: "utf8"
  });

const writeBundle = (patch = {}) => {
  mkdirSync(dirname(fixturePath), { recursive: true });
  writeFileSync(fixturePath, JSON.stringify(createBundle(patch), null, 2));
};

const sessionDiagnostics = ({ historySummary = {}, lastSummary = null } = {}) => ({
  events: [],
  summaries: [],
  historySummary: {
    totalSessions: 1,
    cleanCount: 1,
    warningCount: 0,
    failureCount: 0,
    cleanRate: 100,
    averageDurationSeconds: 300,
    totalWarningEvents: 0,
    totalFailureEvents: 0,
    totalRecoveryEvents: 0,
    totalPlatformApiEvents: 0,
    totalPlatformApiFailures: 0,
    totalQualityEvents: 0,
    totalQualityLiveUpdates: 0,
    totalQualityNextTargets: 0,
    totalQualityUpdateFailures: 0,
    totalChatEvents: 0,
    totalChatReconnectEvents: 0,
    totalChatReconnectFailures: 0,
    totalChatSpeechStarted: 0,
    totalChatSpeechSpoken: 0,
    totalChatSpeechFailures: 0,
    stability: "watch",
    summary: "Recent stream history needs watch: 100% clean across 1 sessions.",
    recommendation: "Capture at least three clean sessions before treating this setup as a baseline.",
    ...historySummary
  },
  lastSummary: lastSummary
    ? {
        id: "session-1",
        startedAt: "2026-06-23T11:00:00.000Z",
        endedAt: "2026-06-23T11:05:00.000Z",
        endReason: "stopped",
        outcome: "clean",
        durationSeconds: 300,
        eventCount: 0,
        warningCount: 0,
        failureCount: 0,
        recoveryEventCount: 0,
        operationFailureCount: 0,
        platformApiEventCount: 0,
        platformApiFailureCount: 0,
        qualityEventCount: 0,
        qualityLiveUpdateCount: 0,
        qualityNextTargetCount: 0,
        qualityUpdateFailureCount: 0,
        chatEventCount: 0,
        chatReconnectEventCount: 0,
        chatReconnectFailureCount: 0,
        chatSpeechStartedCount: 0,
        chatSpeechSpokenCount: 0,
        chatSpeechFailureCount: 0,
        summary: "Clean session.",
        recommendation: "Keep this profile as a known-good baseline.",
        ...lastSummary
      }
    : null
});

const readyEvidencePersistence = () => ({
  status: "ready",
  pendingCount: 0,
  validationRuns: { status: "ready", pendingCount: 0, message: "" },
  sessionSummaries: { status: "ready", pendingCount: 0, message: "" },
  summary: "Validation runs and session summaries are durably retained in encrypted storage.",
  action: "No evidence persistence action is required."
});

const emptySceneFingerprint = "scene2-h11111111-n1-scene-topology1-h741638a5-n2";
const visibleLive2DSceneFingerprint = "scene2-h22222222-n1-scene-topology1-h58822087-n18";

const createBundle = (patch = {}) => {
  const generatedAt = patch.generatedAt ?? new Date().toISOString();
  const generatedAtMs = Date.parse(String(generatedAt));
  const platformPublishingFreshnessCheckedAt = Number.isFinite(generatedAtMs)
    ? new Date(generatedAtMs - 60_000).toISOString()
    : "2026-06-23T11:29:00.000Z";
  const summary = {
    preflightStatus: "ready",
    publicLaunchStatus: "ready",
    publicLaunchCanStart: true,
    publicLaunchWarningCount: 0,
    publicLaunchFailCount: 0,
    publicLaunchStartLockBlocked: false,
    publicLaunchStartLockSummary: "Public start lock is clear.",
    publicLaunchStartLockAction: "Go Live while dashboard freshness remains current.",
    publicLaunchConfirmationEventCount: 1,
    publicLaunchLastConfirmationStatus: "confirmed",
    publicLaunchLastConfirmationAt: generatedAt,
    publicLaunchLastConfirmationMessage:
      "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready.",
    sceneFingerprint: emptySceneFingerprint,
    sourceCount: Array.isArray(patch.scene?.sources) ? patch.scene.sources.length : 0,
    visibleSourceCount: Array.isArray(patch.scene?.sources)
      ? patch.scene.sources.filter((source) => source?.visible === true).length
      : 0,
    textOverlayStatus: "pass",
    textOverlaySourceCount: 2,
    textOverlayVisibleSourceCount: 2,
    textOverlayManualSourceCount: 2,
    textOverlayVisibleManualSourceCount: 2,
    textOverlayRuntimeCaptionSourceCount: 0,
    textOverlayVisibleRuntimeCaptionSourceCount: 0,
    textOverlayRenderVisibleSourceCount: 2,
    textOverlayActiveTimedManualSourceCount: 0,
    textOverlayQueuedTimedManualSourceCount: 0,
    textOverlayExpiredTimedManualSourceCount: 0,
    textOverlayPersistentManualSourceCount: 2,
    textOverlayEmptyVisibleManualSourceCount: 0,
    textOverlayTransparentVisibleSourceCount: 1,
    textOverlaySensitiveContentIssueCount: 0,
    textOverlayDominantBackdropIssueCount: 0,
    textOverlayLayoutRiskIssueCount: 0,
    textOverlaySafeAreaIssueCount: 0,
    textOverlayAvatarOverlapIssueCount: 0,
    textOverlaySummary: "2/2 text overlays on program output.",
    textOverlayRecommendation: "Keep text overlays unchanged.",
    chatOverlayStatus: "pass",
    chatOverlaySourceCount: 1,
    chatOverlayVisibleSourceCount: 1,
    chatOverlayTransparentVisibleSourceCount: 1,
    chatOverlayUrlRedactionDisabledCount: 0,
    chatOverlayOpaqueBackgroundIssueCount: 0,
    chatOverlayLayoutRiskIssueCount: 0,
    chatOverlaySafeAreaIssueCount: 0,
    chatOverlayAvatarOverlapIssueCount: 0,
    chatOverlaySummary: "1/1 chat overlay visible.",
    chatOverlayRecommendation: "Keep chat overlay settings unchanged.",
    nativeCompositionNativeOverlayCount: 4,
    nativeCompositionStillImageOverlayCount: 1,
    nativeCompositionTextOverlayCount: 2,
    nativeCompositionCaptionOverlayCount: 1,
    nativeCompositionChatOverlayCount: 1,
    liveCaptionStatus: "info",
    liveCaptionEnabled: false,
    liveCaptionRecognitionStatus: "unavailable",
    liveCaptionRuntimeSourceCount: 0,
    liveCaptionVisibleRuntimeSourceCount: 0,
    liveCaptionActiveCueCount: 0,
    liveCaptionFinalCueCount: 0,
    liveCaptionTranscriptCount: 0,
    liveCaptionSummary: "Live captions are disabled.",
    liveCaptionRecommendation: "Enable live captions when subtitles are part of the launch plan.",
    launchBlockCount: 0,
    launchWarningCount: 0,
    validationStatus: "ready",
    validationWarningCount: 0,
    validationFailCount: 0,
    validationPendingCount: 0,
    validationRunbookStatus: "complete",
    validationRunbookNextAction: "Archive this support bundle.",
    rehearsalStatus: "ready",
    rehearsalCanPromoteToPublic: true,
    rehearsalScore: 100,
    rehearsalGrade: "A",
    rehearsalWeakAreaCount: 0,
    rehearsalSummary: "Rehearsal is ready to promote to a platform-visible launch.",
    rehearsalPrimaryAction: "Export a support bundle and keep the rehearsed profile unchanged.",
    rehearsalPendingCount: 0,
    rehearsalWarningCount: 0,
    rehearsalFailCount: 0,
    validationEvidenceStatus: "ready",
    validationEvidenceFingerprint: "sve1-ready",
    validationEvidenceLatestRunFingerprint: "svr1-android",
    validationEvidenceRunCount: 2,
    validationEvidenceEligibleRunCount: 2,
    validationEvidenceStaleRunCount: 0,
    validationEvidenceIosPass: true,
    validationEvidenceAndroidPass: true,
    validationEvidencePhysicalDeviceIosPass: true,
    validationEvidencePhysicalDeviceAndroidPass: true,
    validationEvidenceAppBuildMismatch: false,
    validationEvidenceConsistentAppBuild: "rc-1",
    validationEvidenceNativeRuntimeIosPass: true,
    validationEvidenceNativeRuntimeAndroidPass: true,
    validationEvidenceMonitorHoldIosPass: true,
    validationEvidenceMonitorHoldAndroidPass: true,
    validationEvidenceFaceTrackingIosPass: true,
    validationEvidenceFaceTrackingAndroidPass: true,
    validationEvidenceAudioIosPass: true,
    validationEvidenceAudioAndroidPass: true,
    validationEvidenceChatReadoutRunCount: 2,
    validationEvidenceChatReadoutReadyCount: 2,
    validationEvidenceChatReadoutWarningCount: 0,
    validationEvidenceChatReadoutIosPass: true,
    validationEvidenceChatReadoutAndroidPass: true,
    validationEvidencePlatformPublishingIosPass: true,
    validationEvidencePlatformPublishingAndroidPass: true,
    validationEvidencePlatformIngestIosPass: true,
    validationEvidencePlatformIngestAndroidPass: true,
    platformPublishingFreshnessStatus: "fresh",
    platformPublishingFreshnessCheckedAt,
    platformPublishingFreshnessAgeMinutes: 1,
    platformPublishingFreshnessSummary: "YouTube dashboard status was checked 1 minutes ago.",
    platformPublishingFreshnessRecommendation: "Keep this fresh dashboard snapshot with the release-candidate validation run.",
    validationEvidenceRunManifest: [
      manifestRun("ios", "svr1-ios"),
      manifestRun("android", "svr1-android")
    ]
  };

  return {
    app: {
      name: "MobileLiveCaster",
      reportVersion: 1,
      bundleVersion: 64
    },
    generatedAt,
    evidencePersistence: readyEvidencePersistence(),
    quality: {
      resolution: "1280x720",
      width: 1280,
      height: 720,
      fps: 30,
      targetVideoBitrateKbps: 3500,
      targetAudioBitrateKbps: 128,
      estimatedUploadKbps: 4535
    },
    profile: {
      androidPublisherMode: "mediacodec",
      destination: {
        platform: "youtube-live",
        protocol: "rtmps"
      },
      platformPublishing: {
        privacyStatus: "public",
        youtubeBroadcastBoundStreamId: "stream-1",
        titleLength: "Release rehearsal".length,
        twitchCategory: "Just Chatting",
        twitchCategoryId: "509658",
        twitchLanguage: "ja"
      }
    },
    scene: {
      fingerprint: emptySceneFingerprint,
      sourceTopologyFingerprint: "scene-topology1-h741638a5-n2",
      sourceCounts: { screen: 0, pngtuber: 0, live2d: 0, vrm: 0, image: 0, solid: 0, text: 0, chat: 0 },
      visibleSourceCount: 0,
      lockedSourceCount: 0,
      live2dSourceCount: 0,
      sources: []
    },
    ...patch,
    summary: {
      ...summary,
      ...(patch.summary ?? {})
    }
  };
};

const manifestRun = (devicePlatform, fingerprint, patch = {}) => ({
  id: `validation-${devicePlatform}`,
  fingerprint,
  createdAt: "2026-06-23T11:00:00.000Z",
  ageDays: 0,
  fresh: true,
  matchesScope: true,
  eligible: true,
  devicePlatform,
  androidPublisherMode: devicePlatform === "android" ? "mediacodec" : null,
  deviceName: devicePlatform === "ios" ? "iPhone 15 Pro" : "Pixel 8 Pro",
  osVersion: devicePlatform === "ios" ? "iOS 18.5" : "Android 15",
  physicalDevice: true,
  physicalDeviceStatus: "pass",
  appBuild: "rc-1",
  networkProfile: "controlled weak-network throttle 2mbps",
  sceneFingerprint: emptySceneFingerprint,
  targetPlatform: "YouTube Live",
  transport: "rtmps",
  requestedVideoWidth: 1280,
  requestedVideoHeight: 720,
  requestedVideoFps: 30,
  result: "pass",
  nativeRuntimePlatform: devicePlatform,
  nativeRuntimeSessionId: `session-${devicePlatform}`,
  nativeRuntimeSessionStartedAt: "2026-06-23T10:58:00.000Z",
  nativeRuntimeSessionEndedAt: "2026-06-23T11:00:00.000Z",
  nativeRuntimeStatus: "pass",
  nativeRuntimePublisherState: "published",
  nativeRuntimePublisherPublishGeneration: 1,
  nativeRuntimeCurrentPublishVideoFrames: 120,
  nativeRuntimeCurrentPublishAudioFrames: 190,
  nativeRuntimeContinuityStatus: "healthy",
  nativeRuntimeVideoStallCount: 0,
  nativeRuntimeAudioStallCount: 0,
  nativeRuntimeMaxVideoStallDurationMs: 0,
  nativeRuntimeMaxAudioStallDurationMs: 0,
  nativeRuntimeAvSyncStatus: "in-sync",
  nativeRuntimeAvSyncSkewMs: 8,
  nativeRuntimeAvSyncMaxAbsSkewMs: 34,
  nativeRuntimeAvSyncSampleCount: 3_600,
  nativeRuntimeAvSyncOutOfSyncSampleCount: 0,
  nativeRuntimeAvSyncIncidentCount: 0,
  nativeRuntimeAvSyncCriticalIncidentCount: 0,
  nativeRuntimeAvSyncMaxConsecutiveOutOfSyncSamples: 0,
  nativeRuntimeVideoEncoderBackend: devicePlatform === "ios" ? "videotoolbox-h264" : "mediacodec-h264",
  nativeRuntimeAudioEncoderBackend: devicePlatform === "ios" ? "audiotoolbox-aac" : "mediacodec-aac",
  nativeRuntimeEncoderProbeStatus: "pass",
  nativeRuntimeEncoderProbeActiveEncoderInstancesVerified: true,
  nativeRuntimeEncoderProbeVideoEncodedOutputCount: 120,
  nativeRuntimeEncoderProbeAudioEncodedOutputCount: 190,
  nativeRuntimeEncoderProbeVideoBackend: devicePlatform === "ios" ? "videotoolbox-h264" : "mediacodec-h264",
  nativeRuntimeEncoderProbeAudioBackend: devicePlatform === "ios" ? "audiotoolbox-aac" : "mediacodec-aac",
  nativeRuntimeEncoderProbeVideoConfigured: true,
  nativeRuntimeEncoderProbeAudioConfigured: true,
  nativeRuntimeEncoderProbeVideoWidth: 1280,
  nativeRuntimeEncoderProbeVideoHeight: 720,
  nativeRuntimeEncoderProbeVideoFps: 30,
  nativeRuntimeEncoderProbeMatchesRequestedOutput: true,
  nativeRuntimeCongested: false,
  nativeRuntimeQueuedItems: 0,
  nativeRuntimeCacheSize: 0,
  nativeRuntimeDroppedVideoFrames: 0,
  nativeRuntimeDroppedAudioFrames: 0,
  nativeRuntimeCompositionStatus: "applied",
  nativeRuntimeCompositionAppliedCount: 4,
  nativeRuntimeCompositionAppliedKinds: ["caption", "chat", "pngtuber", "text"],
  nativeRuntimeCompositionSkippedCount: 0,
  nativeRuntimeCompositionSkippedKinds: [],
  nativeRuntimeSentVideoFrames: 120,
  nativeRuntimeSentAudioFrames: 190,
  nativeRuntimeBytesWritten: 2_200_000,
  nativeRuntimeMicCaptureStatus: devicePlatform === "android" ? "stopped" : "not-applicable",
  nativeRuntimeMicCaptureBackend: devicePlatform === "android" ? "android-audiorecord-microphone" : "not-applicable",
  nativeRuntimeMicCaptureSampleRate: devicePlatform === "android" ? 48_000 : 0,
  nativeRuntimeMicCaptureFallbackFrames: 0,
  nativeRuntimeMicCaptureLifecycleEventCount: 0,
  nativeRuntimeMicCaptureRouteChangeCount: 0,
  nativeRuntimeMicCaptureInterruptionCount: 0,
  nativeRuntimeMicCaptureRecoveryCount: 0,
  nativeRuntimeMicCaptureRecoveryFailureCount: 0,
  nativeRuntimeMicCaptureUnrecoveredEventCount: 0,
  nativeRuntimeMicCaptureLastRecoveryReason: "",
  nativeRuntimeMicCaptureLastRecoveryAt: 0,
  nativeRuntimeMicCaptureSuspended: false,
  nativeRuntimePlaybackCaptureStatus: devicePlatform === "android" ? "stopped" : "not-applicable",
  nativeRuntimePlaybackCaptureBackend: devicePlatform === "android" ? "android-audio-playback-capture" : "not-applicable",
  nativeRuntimePlaybackCaptureSampleRate: devicePlatform === "android" ? 48_000 : 0,
  nativeRuntimePlaybackCapturedFrames: devicePlatform === "android" ? 96_000 : 0,
  nativeRuntimePlaybackDroppedFrames: devicePlatform === "android" ? 960 : 0,
  nativeRuntimePlaybackUnderrunFrames: devicePlatform === "android" ? 4_000 : 0,
  nativeRuntimePlaybackBufferedFrames: devicePlatform === "android" ? 4_800 : 0,
  nativeRuntimePlaybackCaptureLifecycleEventCount: 0,
  nativeRuntimePlaybackCaptureRouteChangeCount: 0,
  nativeRuntimePlaybackCaptureInterruptionCount: 0,
  nativeRuntimePlaybackCaptureRecoveryCount: 0,
  nativeRuntimePlaybackCaptureRecoveryFailureCount: 0,
  nativeRuntimePlaybackCaptureUnrecoveredEventCount: 0,
  nativeRuntimePlaybackCaptureLastRecoveryReason: "",
  nativeRuntimePlaybackCaptureLastRecoveryAt: 0,
  nativeRuntimePlaybackCaptureSuspended: false,
  nativeRuntimeVideoFrameIntervalSampleCount: 119,
  nativeRuntimeVideoFrameIntervalAverageMs: 33.3,
  nativeRuntimeVideoFrameIntervalMaxMs: 42,
  nativeRuntimeVideoFrameIntervalJitterMs: 8.7,
  nativeRuntimeStillImageAssetCount: 1,
  nativeRuntimeStillImageAssetLoadedCount: 1,
  nativeRuntimeStillImageAssetMissingCount: 0,
  nativeRuntimeStillImageAssetDecodedCount: 1,
  nativeRuntimeStillImageAssetDecodedPixelCount: 921_600,
  nativeRuntimeStillImageAssetCompositedCount: 1,
  nativeRuntimeStillImageAssetCompositedPixelCount: 921_600,
  nativeRuntimeCompositorBackend: devicePlatform === "android" ? "android-canvas-mediacodec" : "ios-replaykit-coregraphics",
  nativeRuntimeCompositedFrameCount: 120,
  nativeRuntimeDroppedFrameCount: 0,
  nativeRuntimeCompositionFailureCount: 0,
  nativeRuntimeLiveRenderGraphReloadCount: 0,
  nativeRuntimeLiveRenderGraphRejectedUpdateCount: 0,
  nativeRuntimeStillImageAssetAppGroupCount: devicePlatform === "ios" ? 1 : 0,
  nativeRuntimeStillImageAssetAppGroupLoadedCount: devicePlatform === "ios" ? 1 : 0,
  nativeRuntimeStillImageAssetAppGroupDecodedCount: devicePlatform === "ios" ? 1 : 0,
  nativeRuntimeStillImageAssetAppGroupDecodedPixelCount: devicePlatform === "ios" ? 921_600 : 0,
  nativeRuntimeStillImageAssetAppGroupCompositedCount: devicePlatform === "ios" ? 1 : 0,
  nativeRuntimeStillImageAssetAppGroupCompositedPixelCount: devicePlatform === "ios" ? 921_600 : 0,
  nativeRuntimeLive2dSourceCount: 0,
  nativeRuntimeLive2dPosePayloadCount: 0,
  nativeRuntimeLive2dActivePoseCount: 0,
  nativeRuntimeLive2dMissingPoseCount: 0,
  nativeRuntimeLive2dRuntimeStatuses: [],
  nativeRuntimeLive2dRendererStatus: "not-required",
  nativeRuntimeLive2dRendererBackend: "none",
  nativeRuntimeLive2dSdkAvailable: false,
  nativeRuntimeLive2dSdkCoreVersion: 0,
  nativeRuntimeLive2dSdkFingerprintVerified: false,
  nativeRuntimeLive2dSdkMode: "none",
  nativeRuntimeLive2dSdkReleaseTrustVerified: false,
  nativeRuntimeLive2dModelLoadedCount: 0,
  nativeRuntimeLive2dRenderedSourceCount: 0,
  nativeRuntimeLive2dRenderMissingCount: 0,
  nativeRuntimeLive2dRenderFailureCount: 0,
  nativeRuntimeLive2dRenderAttemptCount: 0,
  nativeRuntimeLive2dRenderSuccessCount: 0,
  nativeRuntimeLive2dRenderedPixelCount: 0,
  nativeRuntimeLive2dPoseAppliedSourceCount: 0,
  nativeRuntimeVrmSourceCount: 0,
  nativeRuntimeVrmPosePayloadCount: 0,
  nativeRuntimeVrmActivePoseCount: 0,
  nativeRuntimeVrmMissingPoseCount: 0,
  nativeRuntimeVrmRendererStatus: "not-required",
  nativeRuntimeVrmRendererBackend: "none",
  nativeRuntimeVrmModelLoadedCount: 0,
  nativeRuntimeVrmModelVersions: [],
  nativeRuntimeVrmHumanoidBoneCount: 0,
  nativeRuntimeVrmExpressionCount: 0,
  nativeRuntimeVrmMeshPrimitiveCount: 0,
  nativeRuntimeVrmSkinnedMeshPrimitiveCount: 0,
  nativeRuntimeVrmSkinJointCount: 0,
  nativeRuntimeVrmPositionAccessorCount: 0,
  nativeRuntimeVrmVertexCount: 0,
  nativeRuntimeVrmIndexCount: 0,
  nativeRuntimeVrmBoundsAccessorCount: 0,
  nativeRuntimeVrmSkinningAttributePrimitiveCount: 0,
  nativeRuntimeVrmTrianglePrimitiveCount: 0,
  nativeRuntimeVrmUnsupportedPrimitiveModeCount: 0,
  nativeRuntimeVrmNormalAccessorCount: 0,
  nativeRuntimeVrmTexcoordAccessorCount: 0,
  nativeRuntimeVrmMorphTargetCount: 0,
  nativeRuntimeVrmMaterialCount: 0,
  nativeRuntimeVrmTextureCount: 0,
  nativeRuntimeVrmImageCount: 0,
  nativeRuntimeVrmUnsupportedImageMimeCount: 0,
  nativeRuntimeVrmTransparentMaterialCount: 0,
  nativeRuntimeVrmPoseBoneCount: 0,
  nativeRuntimeVrmPoseBoneAppliedCount: 0,
  nativeRuntimeVrmPoseBoneUnsupportedCount: 0,
  nativeRuntimeVrmPoseExpressionCount: 0,
  nativeRuntimeVrmPoseExpressionAppliedCount: 0,
  nativeRuntimeVrmPoseExpressionUnsupportedCount: 0,
  nativeRuntimeVrmRenderedSourceCount: 0,
  nativeRuntimeVrmRenderMissingCount: 0,
  nativeRuntimeVrmRenderFailureCount: 0,
  monitorHoldStatus: "pass",
  monitorHoldSampleCount: 180,
  monitorHoldDurationSeconds: 1800,
  monitorHoldStability: "stable",
  monitorHoldAverageBitrateKbps: 4_400,
  monitorHoldMinimumBitrateKbps: 4_100,
  monitorHoldAverageFps: 29.8,
  monitorHoldMinimumFps: 29.2,
  monitorHoldDroppedFrameIncrease: 0,
  monitorHoldObservedReconnectAttempts: 0,
  faceTrackingStatus: "pass",
  faceTrackingRuntimeFresh: true,
  faceTrackingRuntimeAgeMs: 120,
  faceTrackingFaceLandmarkConfidence: 0.82,
  faceTrackingFaceLandmarkReady: true,
  faceTrackingLandmarkMotionScale: 0.892,
  faceTrackingFaceControlScale: 0.892,
  faceTrackingPreparedPngTuberCount: 1,
  faceTrackingVisibleVrmCount: 0,
  faceTrackingNativeVrmRendererReady: false,
  faceTrackingActiveMotionCount: 1,
  faceTrackingRigIssueCount: 0,
  faceTrackingRigQualityScore: 100,
  faceTrackingRigQualityGrade: "ready",
  faceTrackingRigPartSeparationScore: 100,
  faceTrackingRigDepthContinuityScore: 100,
  faceTrackingRigSemanticSegmentScore: 100,
  faceTrackingRigEyeMouthSegmentScore: 100,
  faceTrackingRigHorizontalAnchorScore: 100,
  faceTrackingRigHighFidelityScore: 100,
  faceTrackingRigHighFidelityGrade: "ready",
  audioStatus: "pass",
  audioMicExpected: true,
  audioMicActivityStatus: "pass",
  audioMicActivitySource: "native-pcm",
  audioMicActivityObservationCount: 3,
  audioMicActivityPeakLevel: 0.2,
  audioMicActivityActivePercent: 100,
  audioMicActivitySessionId: `session-${devicePlatform}`,
  audioMicActivityObservedAt: "2026-06-23T10:59:59.000Z",
  audioMicActivitySessionStartedAt: "2026-06-23T10:58:00.000Z",
  audioMicActivitySessionEndedAt: "2026-06-23T11:00:00.000Z",
  audioMicActivityFreshAtEnd: true,
  audioOutputRoute: "wired-headphones",
  audioMonitorHeadphonesOnly: true,
  audioNativeMonitorRoute: "wired-headphones",
  audioNativeMonitorRouteMatchesOutput: true,
  audioNativeMonitorHeadphonesConnected: true,
  audioNativeMonitorWrittenFrames: 24576,
  audioNativeMonitorDroppedFrames: 0,
  audioNativeMonitorWrittenBuffers: 48,
  audioNativeMonitorDroppedBuffers: 0,
  audioNativeMonitorRunning: true,
  audioMonitorRecoveryCount: 0,
  audioMonitorRecoveryFailureCount: 0,
  audioMonitorLastRecoveryReason: "",
  audioMonitorSuspended: false,
  audioMonitorLatencyStatus: "pass",
  audioMonitorLatencyMs: 92,
  audioMonitorLatencyBudgetMs: 180,
  audioMonitorLatencySource: "native-route-monitor",
  audioMonitorTuningNote: "Wired monitor route measured under release load.",
  audioBluetoothRoute: false,
  audioBluetoothTuningReviewed: false,
  chatReadoutStatus: "pass",
  chatReadoutPlatformChatEnabled: true,
  chatReadoutReaderEnabled: true,
  chatReadoutConnectionPhase: "connected",
  chatReadoutConnectionLabel: "Connected",
  chatReadoutConnectionMessage: "YouTube Live chat is connected.",
  chatReadoutSpokenMessageCount: 1,
  chatReadoutSpeechFailureCount: 0,
  qualityAutomationStatus: "pass",
  qualityAutomationLiveUpdateCount: 1,
  qualityAutomationNextTargetCount: 0,
  qualityAutomationFailureCount: 0,
  nativeRuntimeBitrateAdaptationStatus: "reduced",
  nativeRuntimeControlOwner: "native",
  nativeRuntimeControllerState: "reduced",
  nativeRuntimeBaselineTargetKbps: 3_500,
  nativeRuntimeEffectiveTargetKbps: 2_500,
  nativeRuntimeFloorTargetKbps: 1_200,
  nativeRuntimePendingTargetKbps: 0,
  nativeRuntimeAutomaticReductionCount: 1,
  nativeRuntimeAutomaticRestorationCount: 0,
  nativeRuntimeLastDecisionAt: "2026-06-23T10:59:00.000Z",
  nativeRuntimeInitialVideoBitrateKbps: 3_500,
  nativeRuntimeRequestedVideoBitrateKbps: 2_500,
  nativeRuntimeAppliedVideoBitrateKbps: 2_500,
  nativeRuntimeMinimumAppliedVideoBitrateKbps: 2_500,
  nativeRuntimeLiveVideoBitrateUpdateCount: 1,
  nativeRuntimeLiveVideoBitrateUpdateFailureCount: 0,
  nativeRuntimeLastVideoBitrateUpdateAt: "2026-06-23T10:59:00.000Z",
  platformPublishingPlatform: "youtube-live",
  platformPublishingStatus: "pass",
  platformPublishingFreshnessStatus: "fresh",
  platformPublishingCheckedAt: "2026-06-23T10:59:00.000Z",
  platformPublishingFreshnessAgeMinutes: 1,
  platformPublishingObservedAgeMinutes: 1,
  platformPublishingYoutubeHasBroadcastId: true,
  platformPublishingYoutubeHasStreamId: true,
  platformPublishingYoutubeBroadcastStatus: "live",
  platformPublishingYoutubeBoundStreamId: "stream-1",
  platformPublishingYoutubeBroadcastPrivacyStatus: "public",
  platformPublishingYoutubeStreamStatus: "active",
  platformPublishingYoutubeHealthStatus: "ok",
  platformPublishingYoutubeHealthIssueCount: 0,
  platformPublishingTwitchLiveStatus: "",
  platformPublishingTwitchStartedAt: "",
  platformPublishingTwitchHasCategoryId: false,
  platformPublishingTwitchChannelTitle: "",
  platformPublishingTwitchChannelCategory: "",
  platformPublishingTwitchChannelCategoryId: "",
  platformPublishingTwitchChannelLanguage: "",
  platformPublishingTwitchViewerCount: 0,
  summary: "Validation run retained.",
  recommendation: "Keep this run with release evidence.",
  ...patch
});

const visibleLive2DScene = () => ({
  fingerprint: visibleLive2DSceneFingerprint,
  sourceTopologyFingerprint: "scene-topology1-h58822087-n18",
  sourceCounts: { screen: 0, pngtuber: 0, live2d: 1, vrm: 0, image: 0, solid: 0, text: 0, chat: 0 },
  visibleSourceCount: 1,
  lockedSourceCount: 0,
  live2dSourceCount: 1,
  sources: [{ id: "live2d-visible", kind: "live2d", visible: true, locked: false }]
});

const live2DManifestProof = (devicePlatform) => ({
  nativeRuntimeLive2dSourceCount: 1,
  nativeRuntimeLive2dPosePayloadCount: 1,
  nativeRuntimeLive2dActivePoseCount: 1,
  nativeRuntimeLive2dMissingPoseCount: 0,
  nativeRuntimeLive2dRuntimeStatuses: ["active"],
  nativeRuntimeLive2dRendererStatus: "ready",
  nativeRuntimeLive2dRendererBackend:
    devicePlatform === "ios" ? "cubism-native-metal" : "cubism-native-opengles",
  nativeRuntimeLive2dSdkAvailable: true,
  nativeRuntimeLive2dSdkCoreVersion: 0x05030000,
  nativeRuntimeLive2dSdkFingerprintVerified: true,
  nativeRuntimeLive2dSdkMode: "release",
  nativeRuntimeLive2dSdkReleaseTrustVerified: true,
  nativeRuntimeLive2dModelLoadedCount: 1,
  nativeRuntimeLive2dRenderedSourceCount: 1,
  nativeRuntimeLive2dRenderMissingCount: 0,
  nativeRuntimeLive2dRenderFailureCount: 0,
  nativeRuntimeLive2dRenderAttemptCount: 120,
  nativeRuntimeLive2dRenderSuccessCount: 120,
  nativeRuntimeLive2dRenderedPixelCount: 921_600,
  nativeRuntimeLive2dPoseAppliedSourceCount: 1
});

// 可視 Live2D 1 件 + text 2 (うち caption 1) + chat 1 が native overlay。PNGTuber も VRM も無い
const live2dOnlyAvatarMotionPatch = (rowOverride = () => ({})) => {
  const row = (devicePlatform) =>
    manifestRun(devicePlatform, `svr1-${devicePlatform}`, {
      sceneFingerprint: visibleLive2DSceneFingerprint,
      nativeRuntimeCompositionAppliedKinds: ["caption", "chat", "live2d", "text"],
      nativeRuntimeStillImageAssetCount: 0,
      nativeRuntimeStillImageAssetLoadedCount: 0,
      nativeRuntimeStillImageAssetDecodedCount: 0,
      nativeRuntimeStillImageAssetDecodedPixelCount: 0,
      nativeRuntimeStillImageAssetCompositedCount: 0,
      nativeRuntimeStillImageAssetCompositedPixelCount: 0,
      nativeRuntimeStillImageAssetAppGroupCount: 0,
      nativeRuntimeStillImageAssetAppGroupLoadedCount: 0,
      nativeRuntimeStillImageAssetAppGroupDecodedCount: 0,
      nativeRuntimeStillImageAssetAppGroupDecodedPixelCount: 0,
      nativeRuntimeStillImageAssetAppGroupCompositedCount: 0,
      nativeRuntimeStillImageAssetAppGroupCompositedPixelCount: 0,
      faceTrackingPreparedPngTuberCount: 0,
      faceTrackingVisibleVrmCount: 0,
      faceTrackingNativeVrmRendererReady: false,
      ...live2DManifestProof(devicePlatform),
      ...rowOverride(devicePlatform)
    });

  return {
    scene: visibleLive2DScene(),
    summary: {
      sceneFingerprint: visibleLive2DSceneFingerprint,
      nativeCompositionNativeOverlayCount: 4,
      nativeCompositionStillImageOverlayCount: 0,
      validationEvidenceRunManifest: [row("ios"), row("android")]
    }
  };
};

const twitchManifestRun = (devicePlatform, fingerprint, patch = {}) =>
  manifestRun(devicePlatform, fingerprint, {
    targetPlatform: "Twitch",
    platformPublishingPlatform: "twitch",
    platformPublishingTwitchLiveStatus: "live",
    platformPublishingTwitchStartedAt: "2026-06-23T10:58:00.000Z",
    platformPublishingTwitchHasCategoryId: true,
    platformPublishingTwitchChannelTitle: "Release rehearsal",
    platformPublishingTwitchChannelCategory: "Just Chatting",
    platformPublishingTwitchChannelCategoryId: "509658",
    platformPublishingTwitchChannelLanguage: "ja",
    platformPublishingTwitchViewerCount: 1,
    ...patch
  });

const withoutRigIssueCount = (run) => {
  const { faceTrackingRigIssueCount: _faceTrackingRigIssueCount, ...rest } = run;
  return rest;
};

const withoutRigQuality = (run) => {
  const {
    faceTrackingRigQualityScore: _faceTrackingRigQualityScore,
    faceTrackingRigQualityGrade: _faceTrackingRigQualityGrade,
    faceTrackingRigPartSeparationScore: _faceTrackingRigPartSeparationScore,
    faceTrackingRigDepthContinuityScore: _faceTrackingRigDepthContinuityScore,
    faceTrackingRigSemanticSegmentScore: _faceTrackingRigSemanticSegmentScore,
    faceTrackingRigEyeMouthSegmentScore: _faceTrackingRigEyeMouthSegmentScore,
    faceTrackingRigHorizontalAnchorScore: _faceTrackingRigHorizontalAnchorScore,
    faceTrackingRigHighFidelityScore: _faceTrackingRigHighFidelityScore,
    faceTrackingRigHighFidelityGrade: _faceTrackingRigHighFidelityGrade,
    ...rest
  } = run;
  return rest;
};
