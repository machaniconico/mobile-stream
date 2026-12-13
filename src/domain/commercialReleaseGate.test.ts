import { describe, expect, it } from "vitest";
import {
  createCommercialReleaseGate,
  formatCommercialReleaseGate
} from "./commercialReleaseGate";
import type { NativeRuntimeTelemetry } from "./nativeRuntime";
import { createDefaultStudioProfile } from "./profiles";
import { createReadinessReport } from "./readiness";
import { createDefaultScene } from "./scene";
import { createStreamDiagnostics } from "./streamDiagnostics";
import { createStreamSafetyEvent } from "./streamSessionLog";
import { createNativeRuntimeSessionSummary, normalizeNativeRuntimeSessionSummary } from "./streamSessionSummary";
import { initialStreamState } from "./streamState";
import { createStreamValidationRun, summarizeStreamValidationEvidence } from "./streamValidationEvidence";
import type { SupportBundle } from "./supportBundle";

const now = new Date("2026-06-23T12:00:00.000Z");
const readyEvidencePersistence = (): SupportBundle["evidencePersistence"] => ({
  status: "ready",
  pendingCount: 0,
  validationRuns: { status: "ready", pendingCount: 0, message: "" },
  sessionSummaries: { status: "ready", pendingCount: 0, message: "" },
  summary: "Validation runs and session summaries are durably retained in encrypted storage.",
  action: "No evidence persistence action is required."
});

describe("commercial release gate", () => {
  it("passes a fresh support bundle with complete release evidence", () => {
    const bundle = supportBundle();
    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("ready");
    expect(gate.canRelease).toBe(true);
    expect(gate.issueCounts).toEqual({ warningCount: 0, failureCount: 0 });
    expect(gate.sceneFingerprint).toBe("scene2-h11111111-n1-scene-topology1-h741638a5-n2");
    expect(gate.evidenceFingerprint).toBe("sve1-ready");
    expect(gate.latestRunFingerprint).toBe("svr1-android");
    expect(formatCommercialReleaseGate(gate)).toContain("Can release: yes");
    expect(formatCommercialReleaseGate(gate)).toContain(
      "Scene fingerprint: scene2-h11111111-n1-scene-topology1-h741638a5-n2"
    );
    expect(bundle.evidencePersistence).toMatchObject({
      status: "ready",
      pendingCount: 0,
      validationRuns: { status: "ready", pendingCount: 0 },
      sessionSummaries: { status: "ready", pendingCount: 0 }
    });
    expect(bundle.summary.validationEvidenceRunManifest.find((run) => run.devicePlatform === "android")).toMatchObject({
      nativeRuntimePublisherState: "published",
      nativeRuntimePublisherPublishGeneration: 1,
      nativeRuntimeCurrentPublishVideoFrames: 120,
      nativeRuntimeCurrentPublishAudioFrames: 190,
      nativeRuntimeMicCaptureStatus: "capturing",
      nativeRuntimeMicCaptureBackend: "android-audiorecord-microphone",
      nativeRuntimeMicCaptureSampleRate: 44_100,
      nativeRuntimeMicCaptureFallbackFrames: 0,
      nativeRuntimeMicCaptureRecoveryFailureCount: 0,
      nativeRuntimeMicCaptureUnrecoveredEventCount: 0,
      nativeRuntimeMicCaptureSuspended: false,
      nativeRuntimePlaybackCaptureStatus: "capturing",
      nativeRuntimePlaybackCaptureBackend: "android-audio-playback-capture",
      nativeRuntimePlaybackCaptureSampleRate: 44_100,
      nativeRuntimePlaybackCapturedFrames: 132_300,
      nativeRuntimePlaybackDroppedFrames: 0,
      nativeRuntimePlaybackUnderrunFrames: 0,
      nativeRuntimePlaybackBufferedFrames: 0,
      nativeRuntimePlaybackCaptureUnrecoveredEventCount: 0
    });
  });

  it("blocks support bundles without encrypted evidence persistence proof", () => {
    const bundle = supportBundle();
    delete (bundle as Partial<SupportBundle>).evidencePersistence;

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "evidence-persistence-missing",
        severity: "fail"
      })
    );
  });

  it("blocks malformed support bundles without a summary instead of throwing", () => {
    const bundle = supportBundle();
    delete (bundle as Partial<SupportBundle>).summary;

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "bundle-summary-missing",
        severity: "fail"
      })
    );
  });

  it("blocks unavailable encrypted validation-run storage", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        evidencePersistence: {
          ...readyEvidencePersistence(),
          status: "unavailable",
          validationRuns: {
            status: "unavailable",
            pendingCount: 0,
            message: "Validation-run encrypted storage could not be loaded or verified."
          }
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-run-persistence-unavailable",
        severity: "fail"
      })
    );
  });

  it("blocks loading encrypted session-summary storage", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        evidencePersistence: {
          ...readyEvidencePersistence(),
          status: "loading",
          sessionSummaries: { status: "loading", pendingCount: 0, message: "" }
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "session-summary-persistence-loading",
        severity: "fail"
      })
    );
  });

  it("blocks pending unconfirmed validation runs and session summaries", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        evidencePersistence: {
          ...readyEvidencePersistence(),
          pendingCount: 3,
          validationRuns: { status: "ready", pendingCount: 2, message: "" },
          sessionSummaries: { status: "ready", pendingCount: 1, message: "" }
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        "validation-run-persistence-pending",
        "session-summary-persistence-pending"
      ])
    );
  });

  it("blocks aggregate persistence proof that disagrees with its history states", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        evidencePersistence: {
          ...readyEvidencePersistence(),
          status: "unavailable",
          pendingCount: 1
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "evidence-persistence-inconsistent",
        severity: "fail"
      })
    );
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
    const gate = createCommercialReleaseGate(
      supportBundle({
        evidencePersistence: evidencePersistence as unknown as SupportBundle["evidencePersistence"]
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "evidence-persistence-missing",
        severity: "fail"
      })
    );
  });

  it("blocks support bundles without public launch confirmation summary evidence", () => {
    const bundle = supportBundle();
    delete (bundle.summary as Partial<SupportBundle["summary"]>).publicLaunchConfirmationEventCount;
    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "public-launch-confirmation-evidence"
      })
    );
  });

  it("blocks support bundles without an accepted final public launch confirmation", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          publicLaunchConfirmationEventCount: 0,
          publicLaunchLastConfirmationStatus: "none",
          publicLaunchLastConfirmationAt: null,
          publicLaunchLastConfirmationMessage: ""
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "public-launch-confirmation-evidence",
        detail: "The support bundle is missing valid public launch confirmation summary evidence."
      })
    );
  });

  it("blocks support bundles whose latest public launch confirmation was cancelled", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          publicLaunchConfirmationEventCount: 2,
          publicLaunchLastConfirmationStatus: "cancelled",
          publicLaunchLastConfirmationAt: "2026-06-23T11:29:30.000Z",
          publicLaunchLastConfirmationMessage:
            "YouTube Public launch confirmation was cancelled by the operator. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "public-launch-confirmation-cancelled",
        detail: "The latest public launch confirmation was cancelled by the operator."
      })
    );
  });

  it("blocks public launch confirmation events without target and checklist audit evidence", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          publicLaunchConfirmationEventCount: 1,
          publicLaunchLastConfirmationStatus: "confirmed",
          publicLaunchLastConfirmationAt: "2026-06-23T11:28:00.000Z",
          publicLaunchLastConfirmationMessage: "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "public-launch-confirmation-evidence"
      })
    );
  });

  it("blocks public launch confirmation events whose target differs from the current profile", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          publicLaunchConfirmationEventCount: 1,
          publicLaunchLastConfirmationStatus: "confirmed",
          publicLaunchLastConfirmationAt: "2026-06-23T11:28:00.000Z",
          publicLaunchLastConfirmationMessage:
            "Twitch Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: Twitch, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "public-launch-confirmation-evidence"
      })
    );
  });

  it("blocks public launch confirmation events without clean checklist counts", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          publicLaunchConfirmationEventCount: 1,
          publicLaunchLastConfirmationStatus: "confirmed",
          publicLaunchLastConfirmationAt: "2026-06-23T11:28:00.000Z",
          publicLaunchLastConfirmationMessage:
            "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 8 pass / 1 warn / 0 fail, Public launch checklist still has warnings."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "public-launch-confirmation-evidence"
      })
    );
  });

  it("blocks YouTube public launch confirmation events without dashboard safety audit fragments", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          publicLaunchConfirmationEventCount: 1,
          publicLaunchLastConfirmationStatus: "confirmed",
          publicLaunchLastConfirmationAt: "2026-06-23T11:29:30.000Z",
          publicLaunchLastConfirmationMessage:
            "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: YouTube Live. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "public-launch-confirmation-evidence"
      })
    );
  });

  it("blocks YouTube public launch confirmation events when the retained broadcast status is already live", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          publicLaunchConfirmationEventCount: 1,
          publicLaunchLastConfirmationStatus: "confirmed",
          publicLaunchLastConfirmationAt: "2026-06-23T11:29:30.000Z",
          publicLaunchLastConfirmationMessage:
            "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status live. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "public-launch-confirmation-evidence"
      })
    );
  });

  it("blocks Twitch public launch confirmation events without channel safety audit fragments", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        destination: {
          platform: "twitch",
          protocol: "rtmps"
        },
        summary: {
          publicLaunchConfirmationEventCount: 1,
          publicLaunchLastConfirmationStatus: "confirmed",
          publicLaunchLastConfirmationAt: "2026-06-23T11:29:30.000Z",
          publicLaunchLastConfirmationMessage:
            "Twitch launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: Twitch Auto. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready.",
          platformPublishingFreshnessSummary: "Twitch dashboard status was checked 1 minutes ago.",
          validationEvidenceRunManifest: [twitchManifestRun("ios", "svr1-ios"), twitchManifestRun("android", "svr1-android")]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "public-launch-confirmation-evidence"
      })
    );
  });

  it("blocks Twitch public launch confirmation events when the retained channel status is already live", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        destination: {
          platform: "twitch",
          protocol: "rtmps"
        },
        summary: {
          publicLaunchConfirmationEventCount: 1,
          publicLaunchLastConfirmationStatus: "confirmed",
          publicLaunchLastConfirmationAt: "2026-06-23T11:29:30.000Z",
          publicLaunchLastConfirmationMessage:
            "Twitch launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: Twitch Auto, category Just Chatting, category ID selected, channel status live. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready.",
          platformPublishingFreshnessSummary: "Twitch dashboard status was checked 1 minutes ago.",
          validationEvidenceRunManifest: [twitchManifestRun("ios", "svr1-ios"), twitchManifestRun("android", "svr1-android")]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "public-launch-confirmation-evidence"
      })
    );
  });

  it("accepts Twitch confirmation evidence with retained category and channel audit fragments", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        destination: {
          platform: "twitch",
          protocol: "rtmps"
        },
        summary: {
          publicLaunchConfirmationEventCount: 1,
          publicLaunchLastConfirmationStatus: "confirmed",
          publicLaunchLastConfirmationAt: "2026-06-23T11:29:30.000Z",
          publicLaunchLastConfirmationMessage:
            "Twitch launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: Twitch Auto, category Just Chatting, category ID selected, channel status offline. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready.",
          platformPublishingFreshnessSummary: "Twitch dashboard status was checked 1 minutes ago.",
          validationEvidenceRunManifest: [twitchManifestRun("ios", "svr1-ios"), twitchManifestRun("android", "svr1-android")]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("ready");
    expect(gate.canRelease).toBe(true);
    expect(gate.issues.map((issue) => issue.code)).not.toContain("public-launch-confirmation-evidence");
  });

  it("blocks public launch confirmation events recorded after the support bundle was generated", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        generatedAt: "2026-06-23T11:30:00.000Z",
        summary: {
          publicLaunchConfirmationEventCount: 1,
          publicLaunchLastConfirmationStatus: "confirmed",
          publicLaunchLastConfirmationAt: "2026-06-23T11:31:00.000Z",
          publicLaunchLastConfirmationMessage:
            "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "public-launch-confirmation-evidence"
      })
    );
  });

  it("blocks public launch confirmation events recorded before the latest platform dashboard evidence", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          publicLaunchConfirmationEventCount: 1,
          publicLaunchLastConfirmationStatus: "confirmed",
          publicLaunchLastConfirmationAt: "2026-06-23T11:28:00.000Z",
          platformPublishingFreshnessCheckedAt: "2026-06-23T11:29:00.000Z",
          publicLaunchLastConfirmationMessage:
            "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "public-launch-confirmation-evidence"
      })
    );
  });

  it("blocks public launch confirmation events recorded before the latest validation manifest evidence", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          publicLaunchConfirmationEventCount: 1,
          publicLaunchLastConfirmationStatus: "confirmed",
          publicLaunchLastConfirmationAt: "2026-06-23T11:29:30.000Z",
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              createdAt: "2026-06-23T11:29:45.000Z"
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ],
          publicLaunchLastConfirmationMessage:
            "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "public-launch-confirmation-evidence"
      })
    );
  });

  it("blocks operator confirmation evidence that was retained before stream start succeeded", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          publicLaunchConfirmationEventCount: 1,
          publicLaunchLastConfirmationStatus: "confirmed",
          publicLaunchLastConfirmationAt: "2026-06-23T11:29:30.000Z",
          publicLaunchLastConfirmationMessage:
            "YouTube Public launch confirmation was accepted by the operator. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready."
        }
      }),
      { now }
    );

    expect(gate.canRelease).toBe(false);
    expect(gate.issues.map((issue) => issue.code)).toContain("public-launch-confirmation-evidence");
  });

  it("accepts confirmed public launch events with retained target and checklist audit evidence", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          publicLaunchConfirmationEventCount: 1,
          publicLaunchLastConfirmationStatus: "confirmed",
          publicLaunchLastConfirmationAt: "2026-06-23T11:29:30.000Z",
          publicLaunchLastConfirmationMessage:
            "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("ready");
    expect(gate.canRelease).toBe(true);
    expect(gate.issues.map((issue) => issue.code)).not.toContain("public-launch-confirmation-evidence");
    expect(gate.issues.map((issue) => issue.code)).not.toContain("public-launch-confirmation-cancelled");
  });

  it("accepts redacted safety-event confirmation evidence while retaining target and checklist fragments", () => {
    const event = createStreamSafetyEvent(
      "public-launch-confirmed",
      [
        "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded.",
        "Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing.",
        "OAuth callback mobilelivecaster://oauth/youtube?code=oauthcodeabcdefghijklmnopqrstuvwxyz&state=stateabcdefghijklmnopqrstuvwxyz was already cleared.",
        "Checklist: 9 pass / 0 warn / 0 fail, checked Authorization: Bearer abcdefghijklmnopqrstuvwxyz1234567890."
      ].join(" "),
      new Date("2026-06-23T11:29:30.000Z")
    );

    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          publicLaunchConfirmationEventCount: 1,
          publicLaunchLastConfirmationStatus: "confirmed",
          publicLaunchLastConfirmationAt: event.at,
          publicLaunchLastConfirmationMessage: event.message
        }
      }),
      { now }
    );

    expect(event.message).toContain("Target:");
    expect(event.message).toContain("Checklist:");
    expect(event.message).toContain("[oauth callback redacted]");
    expect(event.message).toContain("Bearer [redacted]");
    expect(event.message).not.toContain("oauthcodeabcdefghijklmnopqrstuvwxyz");
    expect(event.message).not.toContain("abcdefghijklmnopqrstuvwxyz1234567890");
    expect(gate.status).toBe("ready");
    expect(gate.canRelease).toBe(true);
    expect(gate.issues.map((issue) => issue.code)).not.toContain("public-launch-confirmation-evidence");
  });

  it("blocks support bundles with failed completed stream-session evidence", () => {
    const bundle = supportBundle() as SupportBundle & { diagnostics: SupportBundle["diagnostics"] };
    bundle.diagnostics = {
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
    } as SupportBundle["diagnostics"];

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "stream-session-recovery-evidence-failed",
        label: "Stream session recovery evidence"
      })
    );
  });

  it("blocks support bundles with recovery events before commercial release", () => {
    const bundle = supportBundle() as SupportBundle & { diagnostics: SupportBundle["diagnostics"] };
    bundle.diagnostics = {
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
    } as SupportBundle["diagnostics"];

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "stream-session-recovery-events-present",
        detail: "Recent stream session evidence includes 1 recovery event(s); latest session includes 1."
      })
    );
  });

  it("blocks v63 support bundles because commercial mic-activity proof requires v64", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        app: {
          name: "MobileLiveCaster",
          reportVersion: 1,
          bundleVersion: 63
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "bundle-version",
        detail: "Support bundle v63 is older than the required v64."
      })
    );
  });

  it("rejects string support bundle versions instead of coercing the schema", () => {
    const bundle = supportBundle();
    (bundle.app as { bundleVersion: unknown }).bundleVersion = "60";

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(expect.objectContaining({ code: "bundle-version" }));
  });

  it("blocks current support bundles without scene fingerprint evidence", () => {
    const bundle = supportBundle();
    delete (bundle.summary as Partial<SupportBundle["summary"]>).sceneFingerprint;
    delete (bundle.scene as Partial<SupportBundle["scene"]>).fingerprint;
    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "scene-fingerprint-missing"
      })
    );
  });

  it("blocks current support bundles with mismatched scene fingerprints", () => {
    const bundle = supportBundle({
      summary: {
        sceneFingerprint: "scene1-summary"
      }
    });
    bundle.scene.fingerprint = "scene1-scene";
    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "scene-fingerprint-mismatch"
      })
    );
  });

  it("blocks partially zeroed Live2D scene records that disagree with retained topology counts", () => {
    const bundle = supportBundle();
    addVisibleLive2DSource(bundle);
    bundle.scene.sources = [];
    bundle.scene.live2dSourceCount = 0;

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(expect.objectContaining({ code: "scene-source-integrity" }));
  });

  it("blocks consistently zeroed Live2D records that retain the validated scene identity", () => {
    const bundle = supportBundle();
    addVisibleLive2DSource(bundle);
    bundle.scene.sourceTopologyFingerprint = "scene-topology1-h741638a5-n2";
    bundle.scene.sourceCounts.live2d = 0;
    bundle.scene.visibleSourceCount = 0;
    bundle.scene.lockedSourceCount = 0;
    bundle.scene.live2dSourceCount = 0;
    bundle.scene.sources = [];
    bundle.summary.sourceCount = 0;
    bundle.summary.visibleSourceCount = 0;

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(expect.objectContaining({ code: "scene-source-integrity" }));
  });

  it("blocks current support bundles when retained validation runs are from another scene", () => {
    const bundle = supportBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios", sceneFingerprint: "scene1-other" }),
          manifestRun({ devicePlatform: "android", fingerprint: "svr1-android", sceneFingerprint: "scene1-other" })
        ]
      }
    });
    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-scene-fingerprint"
      })
    );
  });

  it("blocks support bundles without v59 text overlay evidence", () => {
    const bundle = supportBundle();
    delete (bundle.summary as Partial<SupportBundle["summary"]>).textOverlayStatus;
    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "text-overlay-evidence-missing"
      })
    );
  });

  it("blocks support bundles without v59 chat overlay evidence", () => {
    const bundle = supportBundle();
    delete (bundle.summary as Partial<SupportBundle["summary"]>).chatOverlayStatus;
    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "chat-overlay-evidence-missing"
      })
    );
  });

  it("blocks support bundles without v59 live caption evidence", () => {
    const bundle = supportBundle();
    delete (bundle.summary as Partial<SupportBundle["summary"]>).liveCaptionStatus;
    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "live-caption-evidence-missing"
      })
    );
  });

  it("blocks current support bundles without native caption overlay summary evidence", () => {
    const bundle = supportBundle();
    delete (bundle.summary as Partial<SupportBundle["summary"]>).nativeCompositionCaptionOverlayCount;
    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "native-caption-overlay-summary-missing"
      })
    );
  });

  it("blocks release when text overlay evidence reports sensitive visible content", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          textOverlayStatus: "fail",
          textOverlaySensitiveContentIssueCount: 1,
          textOverlaySummary: "1 visible text overlay may expose credentials.",
          textOverlayRecommendation: "Remove credentials from visible text overlays before launch."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "text-overlay-evidence-failed"
      })
    );
  });

  it("blocks release when text overlay evidence still has readability or placement warnings", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          textOverlayStatus: "warn",
          textOverlayLayoutRiskIssueCount: 1,
          textOverlaySummary: "1 visible text overlay may clip or be unreadable on mobile output.",
          textOverlayRecommendation: "Increase the text box before public launch."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "text-overlay-evidence-incomplete",
        severity: "fail"
      })
    );
  });

  it("blocks release when retained text evidence has queued or expired timed overlays", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          textOverlayStatus: "pass",
          textOverlayQueuedTimedManualSourceCount: 1,
          textOverlayExpiredTimedManualSourceCount: 1,
          textOverlaySummary: "1 timed text overlay is queued and 1 has expired.",
          textOverlayRecommendation: "Start or hide timed text overlays before launch."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "text-overlay-evidence-incomplete",
        severity: "fail"
      })
    );
  });

  it("blocks contradictory passing text overlay evidence without program-output proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          textOverlayStatus: "pass",
          textOverlayVisibleSourceCount: 1,
          textOverlayVisibleManualSourceCount: 1,
          textOverlayRenderVisibleSourceCount: 0,
          textOverlaySummary: "Text overlay is marked pass without program-output proof.",
          textOverlayRecommendation: "Show the intended text overlay before release approval."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "text-overlay-evidence-incomplete",
        severity: "fail",
        detail: "Text overlay is marked pass without program-output proof."
      })
    );
  });

  it("blocks release when chat overlay evidence reports layout or transparency risk", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          chatOverlayStatus: "warn",
          chatOverlayOpaqueBackgroundIssueCount: 1,
          chatOverlayLayoutRiskIssueCount: 1,
          chatOverlaySummary: "1 visible chat overlay may clip comments or be unreadable.",
          chatOverlayRecommendation: "Increase the chat box before launch."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "chat-overlay-evidence-incomplete",
        severity: "fail"
      })
    );
  });

  it("blocks release when chat overlay evidence fails", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          chatOverlayStatus: "fail",
          chatOverlaySummary: "Visible chat overlay is not safe for public launch.",
          chatOverlayRecommendation: "Fix chat overlay transparency and readability before launch."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "chat-overlay-evidence-failed",
        severity: "fail",
        detail: "Visible chat overlay is not safe for public launch."
      })
    );
  });

  it("blocks release when enabled live captions still need final cue evidence", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          liveCaptionStatus: "warn",
          liveCaptionEnabled: true,
          liveCaptionRecognitionStatus: "listening",
          liveCaptionFinalCueCount: 0,
          liveCaptionSummary: "Live captions are listening, but no final caption cue has been confirmed in this session.",
          liveCaptionRecommendation: "Speak a short test phrase before public launch."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "live-caption-evidence-incomplete"
      })
    );
  });

  it("blocks contradictory passing live-caption evidence without final cue proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          liveCaptionStatus: "pass",
          liveCaptionEnabled: true,
          liveCaptionRecognitionStatus: "listening",
          liveCaptionVisibleRuntimeSourceCount: 1,
          liveCaptionActiveCueCount: 0,
          liveCaptionFinalCueCount: 0,
          liveCaptionTranscriptCount: 0,
          liveCaptionSummary: "Live captions are marked pass without retained final cue proof.",
          liveCaptionRecommendation: "Repeat caption validation before public launch."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "live-caption-evidence-incomplete",
        severity: "fail",
        detail: "Live captions are marked pass without retained final cue proof."
      })
    );
  });

  it("blocks native runtime claims without video frame interval proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeVideoFrameIntervalSampleCount: 0,
              nativeRuntimeVideoFrameIntervalAverageMs: 0,
              nativeRuntimeVideoFrameIntervalMaxMs: 0
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity"
      })
    );
  });

  it.each([
    {
      label: "a current stalled status",
      mutate: (run: ValidationManifestRun) => {
        run.nativeRuntimeContinuityStatus = "video-stalled";
      }
    },
    {
      label: "a recovered stall incident",
      mutate: (run: ValidationManifestRun) => {
        run.nativeRuntimeVideoStallCount = 1;
      }
    },
    {
      label: "a nonzero max duration with zero incident counts",
      mutate: (run: ValidationManifestRun) => {
        run.nativeRuntimeMaxVideoStallDurationMs = 5_000;
      }
    },
    {
      label: "missing legacy continuity fields",
      mutate: (run: ValidationManifestRun) => {
        const legacyRun = run as Partial<ValidationManifestRun>;
        delete legacyRun.nativeRuntimeContinuityStatus;
        delete legacyRun.nativeRuntimeVideoStallCount;
        delete legacyRun.nativeRuntimeAudioStallCount;
        delete legacyRun.nativeRuntimeMaxVideoStallDurationMs;
        delete legacyRun.nativeRuntimeMaxAudioStallDurationMs;
      }
    }
  ])("blocks forged native runtime pass claims with $label", ({ mutate }) => {
    const iosRun = manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios" });
    mutate(iosRun);
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            iosRun,
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
  });

  it("accepts healthy zero-incident native continuity proof", () => {
    const bundle = supportBundle();
    expect(bundle.summary.validationEvidenceRunManifest[0]).toMatchObject({
      nativeRuntimeContinuityStatus: "healthy",
      nativeRuntimeVideoStallCount: 0,
      nativeRuntimeAudioStallCount: 0,
      nativeRuntimeMaxVideoStallDurationMs: 0,
      nativeRuntimeMaxAudioStallDurationMs: 0
    });
    expect(createCommercialReleaseGate(bundle, { now }).status).toBe("ready");
  });

  it("blocks native runtime claims without clean A/V timestamp drift proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeAvSyncStatus: "video-leading",
              nativeRuntimeAvSyncSkewMs: 620,
              nativeRuntimeAvSyncMaxAbsSkewMs: 720,
              nativeRuntimeAvSyncIncidentCount: 1,
              nativeRuntimeAvSyncCriticalIncidentCount: 1
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
  });

  it("blocks recovered A/V drift spikes and insufficient paired sample density", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeAvSyncStatus: "in-sync",
              nativeRuntimeAvSyncSkewMs: 8,
              nativeRuntimeAvSyncMaxAbsSkewMs: 720,
              nativeRuntimeAvSyncSampleCount: 1,
              nativeRuntimeAvSyncOutOfSyncSampleCount: 2,
              nativeRuntimeAvSyncMaxConsecutiveOutOfSyncSamples: 2
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
  });

  it("blocks native runtime claims without valid live render-graph update counters", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeLiveRenderGraphReloadCount: Number.NaN,
              nativeRuntimeLiveRenderGraphRejectedUpdateCount: Number.NaN
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
  });

  it("blocks native runtime claims when live render-graph updates were rejected", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeLiveRenderGraphReloadCount: 2,
              nativeRuntimeLiveRenderGraphRejectedUpdateCount: 1
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
  });

  it("blocks native runtime claims when native compositor dropped frames", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeDroppedFrameCount: 1
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
  });

  it("blocks native runtime claims when retained manifests show publisher congestion or queued frames", () => {
    const congestedGate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeCongested: true
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );
    const queuedGate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeQueuedItems: 2,
              nativeRuntimeCacheSize: 8
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );
    const {
      nativeRuntimeCongested: _nativeRuntimeCongested,
      nativeRuntimeQueuedItems: _nativeRuntimeQueuedItems,
      nativeRuntimeCacheSize: _nativeRuntimeCacheSize,
      ...iosRunWithoutPublisherBackpressure
    } = manifestRun({
      devicePlatform: "ios",
      fingerprint: "svr1-ios"
    });
    const missingProofGate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            iosRunWithoutPublisherBackpressure as ValidationManifestRun,
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(congestedGate.status).toBe("blocked");
    expect(congestedGate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
    expect(queuedGate.status).toBe("blocked");
    expect(queuedGate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
    expect(missingProofGate.status).toBe("blocked");
    expect(missingProofGate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
  });

  it("blocks native runtime claims when retained manifests show publisher video or audio drops", () => {
    const droppedVideoGate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeDroppedVideoFrames: 1
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );
    const droppedAudioGate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeDroppedAudioFrames: 1
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );
    const {
      nativeRuntimeDroppedVideoFrames: _nativeRuntimeDroppedVideoFrames,
      nativeRuntimeDroppedAudioFrames: _nativeRuntimeDroppedAudioFrames,
      ...iosRunWithoutPublisherDrops
    } = manifestRun({
      devicePlatform: "ios",
      fingerprint: "svr1-ios"
    });
    const missingProofGate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            iosRunWithoutPublisherDrops as ValidationManifestRun,
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    for (const gate of [droppedVideoGate, droppedAudioGate, missingProofGate]) {
      expect(gate.status).toBe("blocked");
      expect(gate.issues).toContainEqual(
        expect.objectContaining({
          code: "validation-evidence-manifest-integrity",
          detail: expect.stringContaining("iOS native runtime proof")
        })
      );
    }
  });

  it("blocks iOS native runtime claims without App Group still-image compositor proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeStillImageAssetAppGroupCount: 0,
              nativeRuntimeStillImageAssetAppGroupLoadedCount: 0,
              nativeRuntimeStillImageAssetAppGroupDecodedCount: 0,
              nativeRuntimeStillImageAssetAppGroupDecodedPixelCount: 0,
              nativeRuntimeStillImageAssetAppGroupCompositedCount: 0,
              nativeRuntimeStillImageAssetAppGroupCompositedPixelCount: 0
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity"
      })
    );
  });

  it("blocks iOS native runtime claims without ReplayKit compositor frame proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeCompositorBackend: "none",
              nativeRuntimeCompositedFrameCount: 0
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity"
      })
    );
  });

  // [題, Android 行の上書き, iOS 行の上書き]
  it.each<[string, Partial<Parameters<typeof manifestRun>[0]>, Partial<Parameters<typeof manifestRun>[0]>?]>([
    ["missing SDK verification", { nativeRuntimeLive2dSdkAvailable: false }],
    ["unverified SDK fingerprint", { nativeRuntimeLive2dSdkFingerprintVerified: false }],
    ["development SDK mode", { nativeRuntimeLive2dSdkMode: "development" as const }],
    ["missing release trust", { nativeRuntimeLive2dSdkReleaseTrustVerified: false }],
    ["missing rendered pixels", { nativeRuntimeLive2dRenderedPixelCount: 0 }],
    ["missing pose application", { nativeRuntimeLive2dPoseAppliedSourceCount: 0 }],
    ["non-production renderer backend", { nativeRuntimeLive2dRendererBackend: "canvas-preview" }],
    ["fake test backend", { nativeRuntimeLive2dRendererBackend: "fake-test-pattern" }],
    ["binding-only backend", { nativeRuntimeLive2dRendererBackend: "cubism-native-opengles-binding" }],
    ["clamped renderer status", { nativeRuntimeLive2dRendererStatus: "unavailable" as const }],
    ["an iOS row on the OpenGL ES backend", {}, { nativeRuntimeLive2dRendererBackend: "cubism-native-opengles" }],
    ["an Android row on the Metal backend", { nativeRuntimeLive2dRendererBackend: "cubism-native-metal" }],
    ["an iOS binding-only backend", {}, { nativeRuntimeLive2dRendererBackend: "cubism-native-metal-binding" }],
    [
      "a steady loading row",
      {
        nativeRuntimeLive2dRendererStatus: "loading" as const,
        nativeRuntimeLive2dRenderedSourceCount: 0,
        nativeRuntimeLive2dRenderMissingCount: 1,
        nativeRuntimeLive2dRenderedPixelCount: 0
      }
    ],
    ["an iOS development SDK", {}, { nativeRuntimeLive2dSdkMode: "development" as const }],
    ["missing iOS release trust", {}, { nativeRuntimeLive2dSdkReleaseTrustVerified: false }]
  ])("blocks Live2D native runtime claims with %s", (_label, override, iosOverride) => {
    const bundle = supportBundle({
      summary: {
        validationEvidenceRunManifest: [
          manifestRun({
            devicePlatform: "ios",
            fingerprint: "svr1-ios",
            nativeRuntimeLive2dSourceCount: 1,
            ...iosOverride
          }),
          manifestRun({
            devicePlatform: "android",
            fingerprint: "svr1-android",
            nativeRuntimeLive2dSourceCount: 1,
            ...override
          })
        ]
      }
    });
    addVisibleLive2DSource(bundle);
    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({ code: "validation-evidence-manifest-integrity" })
    );
  });

  it("blocks a visible Live2D scene when retained native runtime rows report zero sources", () => {
    const bundle = supportBundle();
    addVisibleLive2DSource(bundle);

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({ code: "validation-evidence-manifest-integrity" })
    );
  });

  it("passes a visible Live2D scene with release-trusted iOS Metal and Android OpenGL ES proof", () => {
    const bundle = live2dSceneBundle();

    expect(bundle.summary.validationEvidenceRunManifest.map((run) => run.nativeRuntimeLive2dRendererBackend)).toEqual([
      "cubism-native-metal",
      "cubism-native-opengles"
    ]);

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.issues.filter((issue) => issue.severity === "fail")).toEqual([]);
    expect(gate.status).toBe("ready");
  });

  it.each([
    ["both counts reported as zero", { live2dMissingPoseCount: 0, live2dRenderFailureCount: 0 }, true],
    ["an omitted missing-pose count", { live2dRenderFailureCount: 0 }, false],
    ["a fractional missing-pose count", { live2dMissingPoseCount: 0.4, live2dRenderFailureCount: 0 }, false],
    ["an omitted render-failure count", { live2dMissingPoseCount: 0 }, false],
    ["a fractional render-failure count", { live2dMissingPoseCount: 0, live2dRenderFailureCount: 0.4 }, false]
  ] as const)("requires explicit Live2D zeros through the retained manifest with %s", (_label, counts, canRelease) => {
    const bundle = live2dSceneBundle();
    const runtime: NativeRuntimeTelemetry = {
      platform: "android",
      runtimeStatus: "live",
      updatedAt: now.getTime(),
      stale: false,
      elapsedSeconds: 4,
      videoFrames: 120,
      encodedBytes: 2_200_000,
      droppedFrames: 0,
      publisher: {
        state: "published",
        reconnectAttempts: 0,
        sentVideoFrames: 120,
        sentAudioFrames: 190,
        droppedVideoFrames: 0,
        droppedAudioFrames: 0,
        bytesWritten: 2_200_000,
        cacheSize: 120,
        itemsInCache: 0,
        congested: false,
        lastError: ""
      },
      composition: {
        status: "applied",
        appliedCount: 4,
        appliedKinds: ["caption", "chat", "live2d", "text"],
        skippedCount: 0,
        skippedKinds: [],
        live2dSourceCount: 1,
        live2dPosePayloadCount: 1,
        live2dActivePoseCount: 1,
        live2dRendererStatus: "ready",
        live2dRendererBackend: "cubism-native-opengles",
        live2dSdkAvailable: true,
        live2dSdkCoreVersion: 0x05030000,
        live2dSdkFingerprintVerified: true,
        live2dSdkMode: "release",
        live2dSdkReleaseTrustVerified: true,
        live2dModelLoadedCount: 1,
        live2dRenderedSourceCount: 1,
        live2dRenderMissingCount: 0,
        live2dRenderAttemptCount: 120,
        live2dRenderSuccessCount: 120,
        live2dRenderedPixelCount: 921_600,
        live2dPoseAppliedSourceCount: 1,
        message: "",
        ...counts
      },
      message: ""
    };
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const diagnostics = createStreamDiagnostics(scene, profile, createReadinessReport(scene, profile), {
      state: { status: "live" },
      health: initialStreamState.health,
      nativeRuntime: runtime
    });
    const run = createStreamValidationRun({ diagnostics, devicePlatform: "android", result: "warn", now });
    const [row] = summarizeStreamValidationEvidence([run], { now }).runManifest;

    // Use the generated Live2D evidence with the gate fixture's ready evidence for the other release criteria.
    const live2dProof = Object.fromEntries(
      Object.entries(row).filter(([key]) => key.startsWith("nativeRuntimeLive2d"))
    );
    bundle.summary.validationEvidenceRunManifest = bundle.summary.validationEvidenceRunManifest.map((entry) =>
      entry.devicePlatform === "android" ? { ...entry, ...live2dProof } : entry
    );
    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.canRelease).toBe(canRelease);
    if (!canRelease) {
      expect(gate.issues).toContainEqual(
        expect.objectContaining({ code: "validation-evidence-manifest-integrity", severity: "fail" })
      );
    }
    const expectedCounts = {
      live2dMissingPoseCount: runtime.composition.live2dMissingPoseCount === 0 ? 0 : undefined,
      live2dRenderFailureCount: runtime.composition.live2dRenderFailureCount === 0 ? 0 : undefined
    };
    expect(row.nativeRuntimeLive2dMissingPoseCount).toBe(expectedCounts.live2dMissingPoseCount);
    expect(row.nativeRuntimeLive2dRenderFailureCount).toBe(expectedCounts.live2dRenderFailureCount);
    const nativeSummary = createNativeRuntimeSessionSummary(runtime);
    expect(nativeSummary).toMatchObject(expectedCounts);
    expect(normalizeNativeRuntimeSessionSummary({ ...nativeSummary, ...counts })).toMatchObject(expectedCounts);
  });

  it("passes avatar-motion proof for a Live2D-only scene with release proof", () => {
    const bundle = live2dSceneBundle(live2dOnlyAvatarMotionRow);

    expect(bundle.summary.validationEvidenceFaceTrackingIosPass).toBe(true);
    expect(bundle.summary.validationEvidenceFaceTrackingAndroidPass).toBe(true);

    const gate = createCommercialReleaseGate(bundle, { now });
    const codes = gate.issues.map((issue) => issue.code);

    expect(codes).not.toContain("validation-evidence-manifest-integrity");
    expect(codes).not.toContain("validation-evidence-feature-gap");
    expect(gate.status).toBe("ready");
  });

  it.each<[string, (platform: "ios" | "android") => Partial<Parameters<typeof manifestRun>[0]>]>([
    ["a development SDK", () => ({ nativeRuntimeLive2dSdkMode: "development" as const })],
    ["missing release trust", () => ({ nativeRuntimeLive2dSdkReleaseTrustVerified: false })],
    [
      "a loading renderer",
      () => ({
        nativeRuntimeLive2dRendererStatus: "loading" as const,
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
  ])("blocks Live2D-only avatar-motion claims without release proof: %s", (_label, override) => {
    const baseline = createCommercialReleaseGate(live2dSceneBundle(live2dOnlyAvatarMotionRow), { now });
    expect(baseline.issues.map((issue) => issue.code)).not.toContain("validation-evidence-manifest-integrity");

    const gate = createCommercialReleaseGate(
      live2dSceneBundle((platform) => ({ ...live2dOnlyAvatarMotionRow(), ...override(platform) })),
      { now }
    );
    const integrity = gate.issues.find((issue) => issue.code === "validation-evidence-manifest-integrity");

    expect(gate.status).toBe("blocked");
    expect(integrity?.detail).toContain("iOS avatar-motion proof");
    expect(integrity?.detail).toContain("Android avatar-motion proof");
  });

  it("blocks stale bundles and incomplete physical validation proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        generatedAt: "2026-06-21T00:00:00.000Z",
        summary: {
          validationEvidenceStatus: "partial",
          validationEvidenceAndroidPass: false,
          validationEvidenceAudioAndroidPass: false,
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios" }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android", eligible: false, result: "warn" })
          ]
        }
      }),
      { now, maxBundleAgeHours: 24 }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        "bundle-stale",
        "validation-evidence-not-ready",
        "validation-evidence-coverage",
        "validation-evidence-manifest-incomplete",
        "validation-evidence-feature-gap"
      ])
    );
  });

  it("blocks support bundles generated after the verifier time", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        generatedAt: "2026-06-23T12:01:00.000Z"
      }),
      { now, maxBundleAgeHours: 24 }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "bundle-generated-at-future",
        detail: "The support bundle generatedAt timestamp is in the future."
      })
    );
  });

  it("blocks release when current platform publishing status is stale even if retained evidence is complete", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          platformPublishingFreshnessStatus: "stale",
          platformPublishingFreshnessAgeMinutes: 30,
          platformPublishingFreshnessSummary: "YouTube dashboard status is 30 minutes old.",
          platformPublishingFreshnessRecommendation: "Refresh YouTube status within 10 minutes of release approval."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "platform-publishing-freshness",
          severity: "fail",
          label: "Platform publishing freshness",
          detail: "YouTube dashboard status is 30 minutes old."
        })
      ])
    );
    expect(formatCommercialReleaseGate(gate)).toContain("Refresh YouTube status within 10 minutes");
  });

  it("blocks contradictory fresh platform publishing evidence outside the release window", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          platformPublishingFreshnessStatus: "fresh",
          platformPublishingFreshnessAgeMinutes: 11,
          platformPublishingFreshnessSummary: "YouTube dashboard status was checked 11 minutes ago.",
          platformPublishingFreshnessRecommendation: "Refresh YouTube status within 10 minutes of release approval."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "platform-publishing-freshness",
        severity: "fail",
        detail: "YouTube dashboard status was checked 11 minutes ago."
      })
    );
  });

  it("blocks fresh platform publishing evidence without checked-at timestamp proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          platformPublishingFreshnessStatus: "fresh",
          platformPublishingFreshnessCheckedAt: "",
          platformPublishingFreshnessAgeMinutes: 1,
          platformPublishingFreshnessSummary: "YouTube dashboard status was checked 1 minutes ago.",
          platformPublishingFreshnessRecommendation: "Refresh YouTube status within 10 minutes of release approval."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "platform-publishing-freshness",
        label: "Platform publishing freshness"
      })
    );
  });

  it("blocks fresh platform publishing evidence checked after the verifier time", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        generatedAt: "2026-06-23T12:00:00.000Z",
        summary: {
          platformPublishingFreshnessStatus: "fresh",
          platformPublishingFreshnessCheckedAt: "2026-06-23T12:01:00.000Z",
          platformPublishingFreshnessAgeMinutes: 0,
          platformPublishingFreshnessSummary: "YouTube dashboard status was checked 0 minutes ago.",
          platformPublishingFreshnessRecommendation: "Refresh YouTube status within 10 minutes of release approval."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "platform-publishing-freshness",
        label: "Platform publishing freshness"
      })
    );
  });

  it("blocks not-applicable platform publishing freshness for first-party destinations", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          platformPublishingFreshnessStatus: "not-applicable",
          platformPublishingFreshnessAgeMinutes: null,
          platformPublishingFreshnessSummary: "YouTube dashboard freshness is tracked outside first-party app APIs.",
          platformPublishingFreshnessRecommendation: "Keep an external dashboard snapshot with the validation evidence."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "platform-publishing-freshness",
        severity: "fail",
        detail: "YouTube dashboard freshness is tracked outside first-party app APIs."
      })
    );
  });

  it("blocks stale retained validation runs", () => {
    const bundle = supportBundle({
      summary: {
        validationEvidenceRunCount: 3,
        validationEvidenceStaleRunCount: 1,
        validationEvidenceChatReadoutRunCount: 3,
        validationEvidenceChatReadoutReadyCount: 3,
        validationEvidenceChatReadoutWarningCount: 0,
        validationEvidenceRunManifest: [
          manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios" }),
          manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" }),
          manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios-stale", eligible: false, fresh: false })
        ]
      }
    });

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-stale-retained-runs",
        severity: "fail"
      })
    );
    expect(gate.primaryAction).toContain("Clear old retained validation evidence");
  });

  it("blocks public launch checklist warnings", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          publicLaunchStatus: "warning",
          publicLaunchWarningCount: 1
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "public-launch-incomplete",
        severity: "fail"
      })
    );
  });

  it("blocks Go Live preflight warnings", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          preflightStatus: "warning",
          launchWarningCount: 1
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "preflight-incomplete",
        severity: "fail"
      })
    );
  });

  it("blocks commercial validation warnings and pending items", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationWarningCount: 1,
          validationPendingCount: 1
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "commercial-validation-incomplete",
        severity: "fail"
      })
    );
  });

  it("blocks launch rehearsal warnings", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          rehearsalWarningCount: 1,
          rehearsalSummary: "Private rehearsal has one warning.",
          rehearsalPrimaryAction: "Repeat the rehearsal until every warning is resolved."
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "stream-rehearsal-incomplete",
        severity: "fail"
      })
    );
  });

  it("blocks retained manifest count mismatches", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunCount: 2,
          validationEvidenceEligibleRunCount: 3,
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios" }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" }),
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios-extra", eligible: false, fresh: false })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-count-mismatch",
        severity: "fail"
      })
    );
  });

  it("blocks retained manifest runs dated after support bundle generation", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios", createdAt: "2026-06-23T11:45:00.000Z" }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("manifest run(s) are dated after support bundle generatedAt")
      })
    );
  });

  it("blocks retained manifest runs dated after the verifier time", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        generatedAt: "2026-06-23T12:00:00.000Z",
        summary: {
          platformPublishingFreshnessCheckedAt: "2026-06-23T11:59:00.000Z",
          platformPublishingFreshnessAgeMinutes: 1,
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios", createdAt: "2026-06-23T12:01:00.000Z" }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("manifest run(s) are dated after the verifier time")
      })
    );
  });

  it("blocks old support bundle schema versions without retained-run manifests", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        app: {
          name: "MobileLiveCaster",
          reportVersion: 1,
          bundleVersion: 12
        },
        summary: {
          validationEvidenceRunManifest: []
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["bundle-version", "validation-evidence-manifest-missing"])
    );
  });

  it("blocks commercial release when Android direct MediaCodec mode is not selected", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({ androidPublisherMode: "rootencoder" }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "android-publisher-mode-not-commercial",
        detail: expect.stringContaining("rootencoder")
      })
    );
  });

  it("blocks commercial release when Android validation manifest lacks direct MediaCodec publisher proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios" }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android", androidPublisherMode: "rootencoder" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-android-publisher-mode",
        detail: expect.stringContaining("rootencoder")
      })
    );
  });

  it("blocks v20 support bundles that do not carry monitor-hold manifest proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        app: {
          name: "MobileLiveCaster",
          reportVersion: 1,
          bundleVersion: 20
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues.map((issue) => issue.code)).toContain("bundle-version");
  });

  it("blocks commercial release when launch rehearsal has not passed", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          rehearsalStatus: "needs-run",
          rehearsalCanPromoteToPublic: false,
          rehearsalSummary: "Rehearsal still needs 2 checks.",
          rehearsalPrimaryAction: "Start a private or unlisted rehearsal stream from a physical device.",
          rehearsalPendingCount: 2
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "stream-rehearsal-not-ready",
          severity: "fail",
          detail: "Rehearsal still needs 2 checks."
        })
      ])
    );
  });

  it("blocks commercial release when a ready rehearsal carries a low score", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          rehearsalScore: 82,
          rehearsalGrade: "C",
          rehearsalWeakAreaCount: 1
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "stream-rehearsal-score-low",
          severity: "fail",
          detail: "Launch rehearsal score is 82/100 grade C."
        })
      ])
    );
  });


  it("blocks monitor-hold summary claims when the manifest lacks stable duration proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios", monitorHoldDurationSeconds: 59 }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS stable monitor-hold proof")
      })
    );
  });

  it("blocks monitor-hold summary claims when the manifest has drops or reconnects", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              monitorHoldDroppedFrameIncrease: 1,
              monitorHoldObservedReconnectAttempts: 1
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS stable monitor-hold proof")
      })
    );
  });

  it("blocks monitor-hold summary claims when bitrate or FPS telemetry is missing", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              monitorHoldAverageBitrateKbps: 0,
              monitorHoldMinimumBitrateKbps: 0,
              monitorHoldAverageFps: 0,
              monitorHoldMinimumFps: 0
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS stable monitor-hold proof")
      })
    );
  });

  it("blocks avatar-motion summary claims when the manifest lacks fresh tracking runtime proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios", faceTrackingRuntimeFresh: false }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS avatar-motion proof")
      })
    );
  });

  it("blocks avatar-motion summary claims when the manifest lacks native face landmark proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRunWithoutFaceLandmarkProof({ devicePlatform: "ios", fingerprint: "svr1-ios" }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS avatar-motion proof")
      })
    );
  });

  it("blocks avatar-motion summary claims when the manifest has weak native face landmarks", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              faceTrackingFaceLandmarkConfidence: 0.4,
              faceTrackingFaceLandmarkReady: false
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS avatar-motion proof")
      })
    );
  });

  it("blocks avatar-motion summary claims when the manifest lacks motion attenuation proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              faceTrackingLandmarkMotionScale: 0,
              faceTrackingFaceControlScale: 0
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS avatar-motion proof")
      })
    );
  });

  it("blocks avatar-motion summary claims when the manifest lacks explicit PNGTuber or VRM avatar proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              faceTrackingPreparedPngTuberCount: 0,
              faceTrackingVisibleVrmCount: 0,
              faceTrackingNativeVrmRendererReady: false
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS avatar-motion proof")
      })
    );
  });

  it("allows avatar-motion summary claims when VRM-only manifest proof includes native renderer evidence", () => {
    const vrmProof = {
      faceTrackingPreparedPngTuberCount: 0,
      faceTrackingVisibleVrmCount: 1,
      faceTrackingNativeVrmRendererReady: true,
      nativeRuntimeStillImageAssetCount: 0,
      nativeRuntimeStillImageAssetLoadedCount: 0,
      nativeRuntimeStillImageAssetDecodedCount: 0,
      nativeRuntimeStillImageAssetDecodedPixelCount: 0,
      nativeRuntimeStillImageAssetCompositedCount: 0,
      nativeRuntimeStillImageAssetCompositedPixelCount: 0,
      nativeRuntimeVrmSourceCount: 1,
      nativeRuntimeVrmPosePayloadCount: 1,
      nativeRuntimeVrmActivePoseCount: 1,
      nativeRuntimeVrmMissingPoseCount: 0,
      nativeRuntimeVrmRendererStatus: "ready" as const,
      nativeRuntimeVrmRendererBackend: "metal",
      nativeRuntimeVrmModelLoadedCount: 1,
      nativeRuntimeVrmModelVersions: ["1.0"],
      nativeRuntimeVrmHumanoidBoneCount: 54,
      nativeRuntimeVrmExpressionCount: 12,
      nativeRuntimeVrmMeshPrimitiveCount: 4,
      nativeRuntimeVrmSkinnedMeshPrimitiveCount: 4,
      nativeRuntimeVrmSkinJointCount: 54,
      nativeRuntimeVrmPositionAccessorCount: 4,
      nativeRuntimeVrmVertexCount: 24000,
      nativeRuntimeVrmBoundsAccessorCount: 4,
      nativeRuntimeVrmSkinningAttributePrimitiveCount: 4,
      nativeRuntimeVrmTrianglePrimitiveCount: 4,
      nativeRuntimeVrmUnsupportedPrimitiveModeCount: 0,
      nativeRuntimeVrmTexcoordAccessorCount: 4,
      nativeRuntimeVrmMaterialCount: 3,
      nativeRuntimeVrmTextureCount: 2,
      nativeRuntimeVrmImageCount: 2,
      nativeRuntimeVrmUnsupportedImageMimeCount: 0,
      nativeRuntimeVrmPoseBoneCount: 54,
      nativeRuntimeVrmPoseBoneAppliedCount: 54,
      nativeRuntimeVrmPoseBoneUnsupportedCount: 0,
      nativeRuntimeVrmPoseExpressionCount: 2,
      nativeRuntimeVrmPoseExpressionAppliedCount: 2,
      nativeRuntimeVrmPoseExpressionUnsupportedCount: 0,
      nativeRuntimeVrmRenderedSourceCount: 1,
      nativeRuntimeVrmRenderMissingCount: 0,
      nativeRuntimeVrmRenderFailureCount: 0
    };
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              ...vrmProof,
              nativeRuntimeVrmRendererBackend: "metal"
            }),
            manifestRun({
              devicePlatform: "android",
              fingerprint: "svr1-android",
              ...vrmProof,
              nativeRuntimeVrmRendererBackend: "opengl-es"
            })
          ]
        }
      }),
      { now }
    );

    expect(gate.issues).not.toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity"
      })
    );
    expect(gate.status).toBe("ready");
  });

  it("blocks VRM-only manifest proof when renderer backend is not production evidence", () => {
    const vrmProof = {
      faceTrackingPreparedPngTuberCount: 0,
      faceTrackingVisibleVrmCount: 1,
      faceTrackingNativeVrmRendererReady: true,
      nativeRuntimeStillImageAssetCount: 0,
      nativeRuntimeStillImageAssetLoadedCount: 0,
      nativeRuntimeStillImageAssetDecodedCount: 0,
      nativeRuntimeStillImageAssetDecodedPixelCount: 0,
      nativeRuntimeStillImageAssetCompositedCount: 0,
      nativeRuntimeStillImageAssetCompositedPixelCount: 0,
      nativeRuntimeVrmSourceCount: 1,
      nativeRuntimeVrmPosePayloadCount: 1,
      nativeRuntimeVrmActivePoseCount: 1,
      nativeRuntimeVrmMissingPoseCount: 0,
      nativeRuntimeVrmRendererStatus: "ready" as const,
      nativeRuntimeVrmRendererBackend: "native-test",
      nativeRuntimeVrmModelLoadedCount: 1,
      nativeRuntimeVrmModelVersions: ["1.0"],
      nativeRuntimeVrmHumanoidBoneCount: 54,
      nativeRuntimeVrmExpressionCount: 12,
      nativeRuntimeVrmMeshPrimitiveCount: 4,
      nativeRuntimeVrmSkinnedMeshPrimitiveCount: 4,
      nativeRuntimeVrmSkinJointCount: 54,
      nativeRuntimeVrmPositionAccessorCount: 4,
      nativeRuntimeVrmVertexCount: 24000,
      nativeRuntimeVrmBoundsAccessorCount: 4,
      nativeRuntimeVrmSkinningAttributePrimitiveCount: 4,
      nativeRuntimeVrmTrianglePrimitiveCount: 4,
      nativeRuntimeVrmUnsupportedPrimitiveModeCount: 0,
      nativeRuntimeVrmTexcoordAccessorCount: 4,
      nativeRuntimeVrmMaterialCount: 3,
      nativeRuntimeVrmTextureCount: 2,
      nativeRuntimeVrmImageCount: 2,
      nativeRuntimeVrmUnsupportedImageMimeCount: 0,
      nativeRuntimeVrmPoseBoneUnsupportedCount: 0,
      nativeRuntimeVrmPoseExpressionUnsupportedCount: 0,
      nativeRuntimeVrmRenderedSourceCount: 1,
      nativeRuntimeVrmRenderMissingCount: 0,
      nativeRuntimeVrmRenderFailureCount: 0
    };
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios", ...vrmProof }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android", ...vrmProof })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
  });

  it("blocks VRM-only manifest proof when model geometry or texture proof is incomplete", () => {
    const vrmProof = {
      faceTrackingPreparedPngTuberCount: 0,
      faceTrackingVisibleVrmCount: 1,
      faceTrackingNativeVrmRendererReady: true,
      nativeRuntimeStillImageAssetCount: 0,
      nativeRuntimeStillImageAssetLoadedCount: 0,
      nativeRuntimeStillImageAssetDecodedCount: 0,
      nativeRuntimeStillImageAssetDecodedPixelCount: 0,
      nativeRuntimeStillImageAssetCompositedCount: 0,
      nativeRuntimeStillImageAssetCompositedPixelCount: 0,
      nativeRuntimeVrmSourceCount: 1,
      nativeRuntimeVrmPosePayloadCount: 1,
      nativeRuntimeVrmActivePoseCount: 1,
      nativeRuntimeVrmMissingPoseCount: 0,
      nativeRuntimeVrmRendererStatus: "ready" as const,
      nativeRuntimeVrmRendererBackend: "metal",
      nativeRuntimeVrmModelLoadedCount: 1,
      nativeRuntimeVrmHumanoidBoneCount: 54,
      nativeRuntimeVrmExpressionCount: 12,
      nativeRuntimeVrmMeshPrimitiveCount: 4,
      nativeRuntimeVrmSkinnedMeshPrimitiveCount: 4,
      nativeRuntimeVrmSkinJointCount: 54,
      nativeRuntimeVrmPositionAccessorCount: 4,
      nativeRuntimeVrmVertexCount: 24000,
      nativeRuntimeVrmBoundsAccessorCount: 0,
      nativeRuntimeVrmSkinningAttributePrimitiveCount: 4,
      nativeRuntimeVrmTrianglePrimitiveCount: 4,
      nativeRuntimeVrmUnsupportedPrimitiveModeCount: 0,
      nativeRuntimeVrmTexcoordAccessorCount: 0,
      nativeRuntimeVrmMaterialCount: 0,
      nativeRuntimeVrmTextureCount: 0,
      nativeRuntimeVrmImageCount: 2,
      nativeRuntimeVrmUnsupportedImageMimeCount: 0,
      nativeRuntimeVrmPoseBoneUnsupportedCount: 0,
      nativeRuntimeVrmPoseExpressionUnsupportedCount: 0,
      nativeRuntimeVrmRenderedSourceCount: 1,
      nativeRuntimeVrmRenderMissingCount: 0,
      nativeRuntimeVrmRenderFailureCount: 0
    };
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios", ...vrmProof }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
  });

  it("blocks Android native-runtime claims without sustained low-loss playback capture", () => {
    const missingCounterRun = manifestRun({ devicePlatform: "android", fingerprint: "svr1-android-missing" });
    delete (missingCounterRun as Partial<ValidationManifestRun>).nativeRuntimePlaybackDroppedFrames;
    const invalidAndroidRuns = [
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-unavailable",
        nativeRuntimePlaybackCaptureStatus: "unavailable",
        nativeRuntimePlaybackCaptureBackend: "none",
        nativeRuntimePlaybackCaptureSampleRate: 0,
        nativeRuntimePlaybackCapturedFrames: 0
      }),
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-underrun",
        nativeRuntimePlaybackUnderrunFrames: 7_000
      }),
      missingCounterRun,
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-negative",
        nativeRuntimePlaybackDroppedFrames: -1
      }),
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-fractional",
        nativeRuntimePlaybackDroppedFrames: 0.5
      }),
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-nan",
        nativeRuntimePlaybackCaptureSampleRate: Number.NaN
      }),
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-infinite",
        nativeRuntimePlaybackCapturedFrames: Number.POSITIVE_INFINITY
      })
    ];
    const gates = invalidAndroidRuns.map((androidRun) =>
      createCommercialReleaseGate(
        supportBundle({
          summary: {
            validationEvidenceRunManifest: [
              manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios" }),
              androidRun
            ]
          }
        }),
        { now }
      )
    );

    for (const gate of gates) {
      expect(gate.status).toBe("blocked");
      expect(gate.canRelease).toBe(false);
      expect(gate.issues).toContainEqual(
        expect.objectContaining({
          code: "validation-evidence-manifest-integrity",
          detail: expect.stringContaining("Android native runtime proof")
        })
      );
    }
  });

  it("blocks Android native-runtime claims without healthy microphone and playback capture recovery proof", () => {
    const missingMicProof = manifestRun({ devicePlatform: "android", fingerprint: "svr1-android-missing-mic-proof" });
    delete (missingMicProof as Partial<ValidationManifestRun>).nativeRuntimeMicCaptureRecoveryFailureCount;
    const invalidAndroidRuns = [
      missingMicProof,
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-mic-recovering",
        nativeRuntimeMicCaptureStatus: "recovering",
        nativeRuntimeMicCaptureSuspended: true
      }),
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-mic-recovery-failed",
        nativeRuntimeMicCaptureRecoveryFailureCount: 1
      }),
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-mic-unrecovered-interruption",
        nativeRuntimeMicCaptureLifecycleEventCount: 1,
        nativeRuntimeMicCaptureInterruptionCount: 1
      }),
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-playback-unrecovered-route",
        nativeRuntimePlaybackCaptureLifecycleEventCount: 1,
        nativeRuntimePlaybackCaptureRouteChangeCount: 1
      }),
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-playback-suspended",
        nativeRuntimePlaybackCaptureSuspended: true
      }),
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-fractional-fallback",
        nativeRuntimeMicCaptureFallbackFrames: 0.5
      })
    ];

    for (const androidRun of invalidAndroidRuns) {
      const gate = createCommercialReleaseGate(
        supportBundle({
          summary: {
            validationEvidenceRunManifest: [
              manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios" }),
              androidRun
            ]
          }
        }),
        { now }
      );

      expect(gate.status).toBe("blocked");
      expect(gate.issues).toContainEqual(
        expect.objectContaining({
          code: "validation-evidence-manifest-integrity",
          detail: expect.stringContaining("Android native runtime proof")
        })
      );
    }
  });

  it("blocks missing, negative, fractional, positive, or stopped unrecovered Android capture events", () => {
    const missingMicCount = manifestRun({
      devicePlatform: "android",
      fingerprint: "svr1-android-missing-mic-unrecovered"
    });
    delete (missingMicCount as Partial<ValidationManifestRun>).nativeRuntimeMicCaptureUnrecoveredEventCount;
    const missingPlaybackCount = manifestRun({
      devicePlatform: "android",
      fingerprint: "svr1-android-missing-playback-unrecovered"
    });
    delete (missingPlaybackCount as Partial<ValidationManifestRun>)
      .nativeRuntimePlaybackCaptureUnrecoveredEventCount;
    const invalidAndroidRuns = [
      missingMicCount,
      missingPlaybackCount,
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-negative-mic-unrecovered",
        nativeRuntimeMicCaptureUnrecoveredEventCount: -1
      }),
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-fractional-mic-unrecovered",
        nativeRuntimeMicCaptureUnrecoveredEventCount: 0.5
      }),
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-positive-mic-unrecovered",
        nativeRuntimeMicCaptureUnrecoveredEventCount: 1
      }),
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-stopped-mic-unrecovered",
        nativeRuntimeMicCaptureStatus: "stopped",
        nativeRuntimeMicCaptureUnrecoveredEventCount: 1
      }),
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-negative-playback-unrecovered",
        nativeRuntimePlaybackCaptureUnrecoveredEventCount: -1
      }),
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-fractional-playback-unrecovered",
        nativeRuntimePlaybackCaptureUnrecoveredEventCount: 0.5
      }),
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-positive-playback-unrecovered",
        nativeRuntimePlaybackCaptureUnrecoveredEventCount: 1
      }),
      manifestRun({
        devicePlatform: "android",
        fingerprint: "svr1-android-stopped-playback-unrecovered",
        nativeRuntimePlaybackCaptureStatus: "stopped",
        nativeRuntimePlaybackCaptureUnrecoveredEventCount: 1
      })
    ];

    for (const androidRun of invalidAndroidRuns) {
      const gate = createCommercialReleaseGate(
        supportBundle({
          summary: {
            validationEvidenceRunManifest: [
              manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios" }),
              androidRun
            ]
          }
        }),
        { now }
      );

      expect(gate.status).toBe("blocked");
      expect(gate.issues).toContainEqual(
        expect.objectContaining({
          code: "validation-evidence-manifest-integrity",
          detail: expect.stringContaining("Android native runtime proof")
        })
      );
    }
  });

  it("keeps unrecovered capture event counters optional for iOS manifest rows", () => {
    const iosRun = manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios-optional-unrecovered" });
    delete (iosRun as Partial<ValidationManifestRun>).nativeRuntimeMicCaptureUnrecoveredEventCount;
    delete (iosRun as Partial<ValidationManifestRun>).nativeRuntimePlaybackCaptureUnrecoveredEventCount;

    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            iosRun,
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("ready");
    expect(gate.canRelease).toBe(true);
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
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios" }),
            manifestRun({
              devicePlatform: "android",
              fingerprint: "svr1-android",
              ...recoveredCaptureProof
            })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("ready");
    expect(gate.canRelease).toBe(true);
  });

  it("blocks native-runtime summary claims when the manifest lacks native frame proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios", nativeRuntimeSentVideoFrames: 0 }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
  });

  it("blocks native-runtime claims with missing, inactive, zero, fractional, or malformed current publisher proof", () => {
    const invalidCases: Array<{
      label: string;
      mutate: (run: Record<string, unknown>) => void;
    }> = [
      {
        label: "missing publisher fields",
        mutate: (run) => {
          delete run.nativeRuntimePublisherState;
          delete run.nativeRuntimePublisherPublishGeneration;
          delete run.nativeRuntimeCurrentPublishVideoFrames;
          delete run.nativeRuntimeCurrentPublishAudioFrames;
        }
      },
      {
        label: "reconnecting publisher state",
        mutate: (run) => {
          run.nativeRuntimePublisherState = "reconnecting";
        }
      },
      {
        label: "zero publisher generation",
        mutate: (run) => {
          run.nativeRuntimePublisherPublishGeneration = 0;
        }
      },
      {
        label: "zero current video frames",
        mutate: (run) => {
          run.nativeRuntimeCurrentPublishVideoFrames = 0;
        }
      },
      {
        label: "zero current audio frames",
        mutate: (run) => {
          run.nativeRuntimeCurrentPublishAudioFrames = 0;
        }
      },
      {
        label: "fractional current publisher counters",
        mutate: (run) => {
          run.nativeRuntimePublisherPublishGeneration = 1.5;
          run.nativeRuntimeCurrentPublishVideoFrames = 120.5;
          run.nativeRuntimeCurrentPublishAudioFrames = 190.5;
        }
      },
      {
        label: "malformed current publisher counters",
        mutate: (run) => {
          run.nativeRuntimePublisherPublishGeneration = "1";
          run.nativeRuntimeCurrentPublishVideoFrames = "120";
          run.nativeRuntimeCurrentPublishAudioFrames = "190";
        }
      }
    ];

    for (const { label, mutate } of invalidCases) {
      const iosRun = manifestRun({ devicePlatform: "ios", fingerprint: `svr1-ios-${label}` });
      mutate(iosRun as unknown as Record<string, unknown>);
      const gate = createCommercialReleaseGate(
        supportBundle({
          summary: {
            validationEvidenceRunManifest: [
              iosRun,
              manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
            ]
          }
        }),
        { now }
      );

      expect(gate.status, label).toBe("blocked");
      expect(gate.issues, label).toContainEqual(
        expect.objectContaining({
          code: "validation-evidence-manifest-integrity",
          detail: expect.stringContaining("iOS native runtime proof")
        })
      );
    }
  });

  it("accepts matching requested and native encoder output-format proof", () => {
    const gate = createCommercialReleaseGate(supportBundle(), { now });

    expect(gate.status).toBe("ready");
    expect(gate.issues.map((issue) => issue.code)).not.toContain("validation-evidence-manifest-integrity");
  });

  it("blocks bundles without valid current stream output quality evidence", () => {
    const bundle = supportBundle();
    delete (bundle as Partial<SupportBundle>).quality;

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(expect.objectContaining({ code: "stream-output-quality" }));
  });

  it("blocks retained output proof recorded for a different current quality", () => {
    const bundle = supportBundle();
    bundle.quality = {
      ...bundle.quality,
      resolution: "1920x1080",
      width: 1920,
      height: 1080,
      fps: 60
    };

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(expect.objectContaining({ code: "validation-evidence-manifest-scope" }));
  });

  it("blocks missing, malformed, fractional, mismatched, or unconfigured native encoder output proof", () => {
    const invalidCases: Array<{
      label: string;
      mutate: (run: Record<string, unknown>) => void;
    }> = [
      {
        label: "missing output proof",
        mutate: (run) => {
          delete run.nativeRuntimeEncoderProbeStatus;
          delete run.nativeRuntimeEncoderProbeActiveEncoderInstancesVerified;
          delete run.nativeRuntimeEncoderProbeVideoEncodedOutputCount;
          delete run.nativeRuntimeEncoderProbeAudioEncodedOutputCount;
          delete run.nativeRuntimeEncoderProbeVideoConfigured;
          delete run.nativeRuntimeEncoderProbeAudioConfigured;
          delete run.nativeRuntimeEncoderProbeVideoWidth;
          delete run.nativeRuntimeEncoderProbeVideoHeight;
          delete run.nativeRuntimeEncoderProbeVideoFps;
        }
      },
      {
        label: "active encoder instances not verified",
        mutate: (run) => {
          run.nativeRuntimeEncoderProbeActiveEncoderInstancesVerified = false;
        }
      },
      {
        label: "zero video encoded output",
        mutate: (run) => {
          run.nativeRuntimeEncoderProbeVideoEncodedOutputCount = 0;
        }
      },
      {
        label: "zero audio encoded output",
        mutate: (run) => {
          run.nativeRuntimeEncoderProbeAudioEncodedOutputCount = 0;
        }
      },
      {
        label: "video encoder not configured",
        mutate: (run) => {
          run.nativeRuntimeEncoderProbeVideoConfigured = false;
        }
      },
      {
        label: "audio encoder not configured",
        mutate: (run) => {
          run.nativeRuntimeEncoderProbeAudioConfigured = false;
        }
      },
      {
        label: "invalid probe backends",
        mutate: (run) => {
          run.nativeRuntimeEncoderProbeVideoBackend = "none";
          run.nativeRuntimeEncoderProbeAudioBackend = "none";
        }
      },
      {
        label: "fractional requested output",
        mutate: (run) => {
          run.requestedVideoWidth = 1280.5;
          run.requestedVideoHeight = 720.5;
          run.requestedVideoFps = 30.5;
        }
      },
      {
        label: "malformed probe output",
        mutate: (run) => {
          run.nativeRuntimeEncoderProbeVideoWidth = "1280";
          run.nativeRuntimeEncoderProbeVideoHeight = "720";
          run.nativeRuntimeEncoderProbeVideoFps = "30";
        }
      },
      {
        label: "mismatched width",
        mutate: (run) => {
          run.nativeRuntimeEncoderProbeVideoWidth = 1920;
        }
      },
      {
        label: "mismatched height",
        mutate: (run) => {
          run.nativeRuntimeEncoderProbeVideoHeight = 1080;
        }
      },
      {
        label: "mismatched fps",
        mutate: (run) => {
          run.nativeRuntimeEncoderProbeVideoFps = 60;
        }
      },
      {
        label: "unproven exact match",
        mutate: (run) => {
          run.nativeRuntimeEncoderProbeMatchesRequestedOutput = false;
        }
      }
    ];

    for (const { label, mutate } of invalidCases) {
      const iosRun = manifestRun({ devicePlatform: "ios", fingerprint: `svr1-ios-output-${label}` });
      mutate(iosRun as unknown as Record<string, unknown>);
      const gate = createCommercialReleaseGate(
        supportBundle({
          summary: {
            validationEvidenceRunManifest: [
              iosRun,
              manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
            ]
          }
        }),
        { now }
      );

      expect(gate.status, label).toBe("blocked");
      expect(gate.issues, label).toContainEqual(
        label === "fractional requested output"
          ? expect.objectContaining({ code: "validation-evidence-manifest-scope" })
          : expect.objectContaining({
              code: "validation-evidence-manifest-integrity",
              detail: expect.stringContaining("iOS native runtime proof")
            })
      );
    }
  });

  it("blocks native-runtime summary claims when the manifest uses non-production encoder backends", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "android",
              fingerprint: "svr1-android",
              nativeRuntimeVideoEncoderBackend: "rootencoder",
              nativeRuntimeAudioEncoderBackend: "rootencoder"
            }),
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("Android native runtime proof")
      })
    );
  });

  it("blocks native-runtime summary claims when the manifest has missing compositor assets", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeStillImageAssetLoadedCount: 0,
              nativeRuntimeStillImageAssetMissingCount: 1
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
  });

  it("blocks native-runtime summary claims when still-image compositor assets are not decoded", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeStillImageAssetCount: 1,
              nativeRuntimeStillImageAssetLoadedCount: 1,
              nativeRuntimeStillImageAssetMissingCount: 0,
              nativeRuntimeStillImageAssetDecodedCount: 0,
              nativeRuntimeStillImageAssetDecodedPixelCount: 0,
              nativeRuntimeStillImageAssetCompositedCount: 0,
              nativeRuntimeStillImageAssetCompositedPixelCount: 0
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
  });

  it("blocks native-runtime summary claims when still-image compositor assets are not composited", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeStillImageAssetCount: 1,
              nativeRuntimeStillImageAssetLoadedCount: 1,
              nativeRuntimeStillImageAssetMissingCount: 0,
              nativeRuntimeStillImageAssetDecodedCount: 1,
              nativeRuntimeStillImageAssetDecodedPixelCount: 921_600,
              nativeRuntimeStillImageAssetCompositedCount: 0,
              nativeRuntimeStillImageAssetCompositedPixelCount: 0
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
  });

  it("blocks native-runtime summary claims when the manifest lacks applied overlay proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeCompositionAppliedCount: 0,
              nativeRuntimeCompositionSkippedCount: 0,
              nativeRuntimeStillImageAssetCount: 1,
              nativeRuntimeStillImageAssetLoadedCount: 1,
              nativeRuntimeStillImageAssetMissingCount: 0
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
  });

  it("blocks native-runtime summary claims when the manifest only proves still-image overlays", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          nativeCompositionNativeOverlayCount: 4,
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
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
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
  });

  it("blocks native-runtime summary claims when the manifest omits text, caption, and chat overlay kinds", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          nativeCompositionNativeOverlayCount: 4,
          nativeCompositionTextOverlayCount: 2,
          nativeCompositionCaptionOverlayCount: 1,
          nativeCompositionChatOverlayCount: 1,
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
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
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
  });

  it("blocks native-runtime summary claims when the manifest reports subtitle overlays as generic text", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          nativeCompositionNativeOverlayCount: 4,
          nativeCompositionTextOverlayCount: 2,
          nativeCompositionCaptionOverlayCount: 1,
          nativeCompositionChatOverlayCount: 1,
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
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
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
  });

  it("blocks native-runtime summary claims when the manifest lacks VRM renderer proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeVrmSourceCount: 1,
              nativeRuntimeVrmPosePayloadCount: 1,
              nativeRuntimeVrmActivePoseCount: 1,
              nativeRuntimeVrmRendererStatus: "unavailable",
              nativeRuntimeVrmModelLoadedCount: 1,
              nativeRuntimeVrmRenderedSourceCount: 0,
              nativeRuntimeVrmRenderMissingCount: 1
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS native runtime proof")
      })
    );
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
      ] as const;
      const cases: Array<{
        label: string;
        expectedReady: boolean;
        mutate: (run: Record<string, unknown>) => void;
      }> = [
        { label: "ready active proof", expectedReady: true, mutate: () => undefined },
        ...fields.map((field) => ({
          label: `missing ${field}`,
          expectedReady: false,
          mutate: (run: Record<string, unknown>) => {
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
      return (["ios", "android"] as const).flatMap((devicePlatform) =>
        cases.map((testCase) => ({ devicePlatform, ...testCase }))
      );
    })()
  )("$devicePlatform $label", ({ devicePlatform, expectedReady, mutate }) => {
    const bundle = supportBundle();
    const run = bundle.summary.validationEvidenceRunManifest.find(
      (candidate) => candidate.devicePlatform === devicePlatform
    );
    expect(run).toBeDefined();
    mutate(run as unknown as Record<string, unknown>);

    const gate = createCommercialReleaseGate(bundle, { now });
    const issueCodes = gate.issues.map((issue) => issue.code);

    expect(gate.status).toBe(expectedReady ? "ready" : "blocked");
    expect(issueCodes.includes("validation-evidence-manifest-audio-monitor")).toBe(!expectedReady);
    expect(issueCodes.includes("validation-evidence-manifest-integrity")).toBe(!expectedReady);
  });

  it("blocks audio summary claims when the manifest lacks native monitor write proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios", audioNativeMonitorWrittenFrames: 0 }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS mic/headphone proof")
      })
    );
  });

  it("blocks audio summary claims when the manifest has monitor drops or missing headphone proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              audioNativeMonitorHeadphonesConnected: false,
              audioNativeMonitorDroppedFrames: 1
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS mic/headphone proof")
      })
    );
  });

  it("blocks audio summary claims when native monitor recovery is unhealthy", () => {
    const unhealthyMonitorCases = [
      { audioNativeMonitorRunning: false },
      { audioMonitorSuspended: true },
      { audioMonitorRecoveryFailureCount: 1 }
    ] satisfies Array<Partial<ValidationManifestRun>>;

    for (const monitorPatch of unhealthyMonitorCases) {
      const gate = createCommercialReleaseGate(
        supportBundle({
          summary: {
            validationEvidenceRunManifest: [
              manifestRun({
                devicePlatform: "ios",
                fingerprint: "svr1-ios",
                ...monitorPatch
              }),
              manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
            ]
          }
        }),
        { now }
      );

      expect(gate.status).toBe("blocked");
      expect(gate.issues).toContainEqual(
        expect.objectContaining({
          code: "validation-evidence-manifest-integrity",
          detail: expect.stringContaining("iOS mic/headphone proof")
        })
      );
    }
  });

  it("blocks audio summary claims when monitor proof is not routed to headphones", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              audioMonitorHeadphonesOnly: false,
              audioOutputRoute: "speaker",
              audioNativeMonitorRoute: "speaker",
              audioNativeMonitorRouteMatchesOutput: true,
              audioNativeMonitorHeadphonesConnected: false
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS mic/headphone proof")
      })
    );
  });

  it("blocks audio summary claims when the app output route and native monitor route do not match", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              audioOutputRoute: "wired-headphones",
              audioNativeMonitorRoute: "bluetooth-a2dp",
              audioNativeMonitorRouteMatchesOutput: false
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS mic/headphone proof")
      })
    );
  });

  it("blocks audio summary claims when Bluetooth monitor evidence lacks a tuning review", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              audioBluetoothRoute: true,
              audioBluetoothTuningReviewed: false
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS mic/headphone proof")
      })
    );
  });

  it("blocks audio summary claims when retained monitor latency lacks a measurement source", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              audioMonitorLatencySource: ""
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS mic/headphone proof")
      })
    );
  });

  it("blocks Bluetooth audio summary claims when retained tuning note is missing", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              audioBluetoothRoute: true,
              audioBluetoothTuningReviewed: true,
              audioMonitorTuningNote: ""
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS mic/headphone proof")
      })
    );
  });

  it("blocks audio summary claims when retained monitor latency exceeds the route budget", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              audioMonitorLatencyMs: 260,
              audioMonitorLatencyBudgetMs: 180
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS mic/headphone proof")
      })
    );
  });

  it("blocks avatar-motion summary claims when the manifest retains still-image rig issues", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios", faceTrackingRigIssueCount: 1 }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS avatar-motion proof")
      })
    );
  });

  it("blocks avatar-motion summary claims when the manifest omits still-image rig quality proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRunWithoutRigQuality({ devicePlatform: "ios", fingerprint: "svr1-ios" }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS avatar-motion proof")
      })
    );
  });

  it("blocks avatar-motion summary claims when the manifest has low still-image high-fidelity rig proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              faceTrackingRigHighFidelityScore: 78,
              faceTrackingRigHighFidelityGrade: "review"
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS avatar-motion proof")
      })
    );
  });

  it("blocks avatar-motion summary claims when the manifest has low semantic segment proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              faceTrackingRigSemanticSegmentScore: 78
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS avatar-motion proof")
      })
    );
  });

  it("blocks avatar-motion summary claims when the manifest has low eye-mouth segment proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              faceTrackingRigEyeMouthSegmentScore: 78
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS avatar-motion proof")
      })
    );
  });

  it("blocks avatar-motion summary claims when the manifest has low horizontal anchor proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              faceTrackingRigHorizontalAnchorScore: 78
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS avatar-motion proof")
      })
    );
  });

  it("blocks chat-readout summary claims when the manifest has no spoken chat success", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios", chatReadoutSpokenMessageCount: 0 }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS spoken chat-readout proof")
      })
    );
  });

  it("blocks chat-readout summary claims when the manifest lacks connected platform chat proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              chatReadoutConnectionPhase: "idle"
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS spoken chat-readout proof")
      })
    );
  });

  it("blocks chat-readout summary claims when the manifest lacks retained connection message proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              chatReadoutConnectionMessage: ""
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS spoken chat-readout proof")
      })
    );
  });

  it("blocks chat-readout summary counters that do not match retained manifest rows", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunCount: 3,
          validationEvidenceEligibleRunCount: 3,
          validationEvidenceChatReadoutRunCount: 3,
          validationEvidenceChatReadoutReadyCount: 3,
          validationEvidenceChatReadoutWarningCount: 0,
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios" }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" }),
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios-chat-warn",
              createdAt: "2026-06-23T10:00:00.000Z",
              result: "warn",
              chatReadoutStatus: "warn",
              chatReadoutConnectionMessage: ""
            })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("chat readout ready count summary=3 manifest=2")
      })
    );
  });

  it("blocks chat-readout summary claims when the manifest keeps speech failures", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios", chatReadoutSpeechFailureCount: 1 }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS spoken chat-readout proof")
      })
    );
  });

  it("blocks release when retained manifests lack controlled weak-network quality automation proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              qualityAutomationLiveUpdateCount: 0,
              qualityAutomationNextTargetCount: 0
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-quality-automation-gap",
        detail: expect.stringContaining("iOS")
      })
    );
  });

  it("blocks live quality automation claims without successful native bitrate application proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeBitrateAdaptationStatus: "failed",
              nativeRuntimeLiveVideoBitrateUpdateCount: 0,
              nativeRuntimeLiveVideoBitrateUpdateFailureCount: 1
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-quality-automation-gap",
        detail: expect.stringContaining("iOS")
      })
    );
  });

  it("blocks live quality automation claims without native controller ownership and an automatic reduction", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeControlOwner: "none",
              nativeRuntimeAutomaticReductionCount: 0
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-quality-automation-gap",
        detail: expect.stringContaining("iOS")
      })
    );
  });

  it("accepts next-start-only quality automation without inventing native live update proof", () => {
    const nextStartOnly = {
      qualityAutomationLiveUpdateCount: 0,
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
    } as const;
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios", ...nextStartOnly }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android", ...nextStartOnly })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("ready");
  });

  it("blocks next-start-only evidence when a required v59 counter is missing", () => {
    const iosRun = manifestRun({
      devicePlatform: "ios",
      fingerprint: "svr1-ios",
      qualityAutomationLiveUpdateCount: 0,
      qualityAutomationNextTargetCount: 1,
      nativeRuntimeBitrateAdaptationStatus: null,
      nativeRuntimeLiveVideoBitrateUpdateCount: 0,
      nativeRuntimeLiveVideoBitrateUpdateFailureCount: 0,
      nativeRuntimeLastVideoBitrateUpdateAt: ""
    });
    const androidRun = manifestRun({
      devicePlatform: "android",
      fingerprint: "svr1-android",
      qualityAutomationLiveUpdateCount: 0,
      qualityAutomationNextTargetCount: 1,
      nativeRuntimeBitrateAdaptationStatus: null,
      nativeRuntimeLiveVideoBitrateUpdateCount: 0,
      nativeRuntimeLiveVideoBitrateUpdateFailureCount: 0,
      nativeRuntimeLastVideoBitrateUpdateAt: ""
    });
    delete (iosRun as Partial<ValidationManifestRun>).qualityAutomationLiveUpdateCount;
    delete (androidRun as Partial<ValidationManifestRun>).qualityAutomationLiveUpdateCount;

    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [iosRun, androidRun]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({ code: "validation-evidence-quality-automation-gap" })
    );
  });

  it.each([
    ["negative", -1],
    ["fractional", 0.5]
  ])("blocks %s quality automation counters", (_label, invalidCount) => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              qualityAutomationLiveUpdateCount: invalidCount
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({ code: "validation-evidence-quality-automation-gap" })
    );
  });

  it("blocks native adaptive bitrate timestamps copied from an older session", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeLastDecisionAt: "2026-06-23T10:00:00.000Z",
              nativeRuntimeLastVideoBitrateUpdateAt: "2026-06-23T10:00:01.000Z"
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({ code: "validation-evidence-quality-automation-gap" })
    );
  });

  it("blocks live native adaptive bitrate proof without retained session identity", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeSessionId: null
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({ code: "validation-evidence-quality-automation-gap" })
    );
  });

  it("blocks old adaptive decisions even when they fall inside a long retained session", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeSessionStartedAt: "2026-06-23T09:00:00.000Z",
              nativeRuntimeSessionEndedAt: "2026-06-23T11:00:00.000Z",
              nativeRuntimeLastDecisionAt: "2026-06-23T09:30:00.000Z",
              nativeRuntimeLastVideoBitrateUpdateAt: "2026-06-23T09:30:01.000Z"
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({ code: "validation-evidence-quality-automation-gap" })
    );
  });

  it("blocks release when quality automation proof was recorded under a normal network profile", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              networkProfile: "private test"
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-quality-automation-gap",
        detail: expect.stringContaining("iOS")
      })
    );
  });

  it("blocks platform dashboard summary claims when the manifest lacks destination identity proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              platformPublishingYoutubeHasBroadcastId: false
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS platform dashboard proof")
      })
    );
  });

  it("blocks YouTube platform dashboard claims when retained privacy proof does not match the profile", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              platformPublishingYoutubeBroadcastPrivacyStatus: "private"
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS platform dashboard proof")
      })
    );
  });

  it("blocks YouTube platform dashboard claims when retained bound stream proof does not match the profile", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              platformPublishingYoutubeBoundStreamId: "other-stream"
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS platform dashboard proof")
      })
    );
  });

  it("blocks Twitch platform dashboard claims when the manifest lacks channel metadata proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        destination: {
          platform: "twitch",
          protocol: "rtmps"
        },
        summary: {
          platformPublishingFreshnessSummary: "Twitch dashboard status was checked 1 minutes ago.",
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              targetPlatform: "Twitch",
              platformPublishingPlatform: "twitch",
              platformPublishingTwitchLiveStatus: "live",
              platformPublishingTwitchStartedAt: "2026-06-23T10:58:00.000Z",
              platformPublishingTwitchHasCategoryId: true,
              platformPublishingTwitchViewerCount: 1
            }),
            manifestRun({
              devicePlatform: "android",
              fingerprint: "svr1-android",
              targetPlatform: "Twitch",
              platformPublishingPlatform: "twitch",
              platformPublishingTwitchLiveStatus: "live",
              platformPublishingTwitchStartedAt: "2026-06-23T10:58:00.000Z",
              platformPublishingTwitchHasCategoryId: true,
              platformPublishingTwitchViewerCount: 1
            })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("platform dashboard proof")
      })
    );
  });

  it("blocks Twitch platform dashboard claims when retained channel metadata does not match the profile", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        destination: {
          platform: "twitch",
          protocol: "rtmps"
        },
        platformPublishing: {
          twitchCategory: "Just Chatting",
          twitchCategoryId: "509658",
          twitchLanguage: "ja"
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
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS platform dashboard proof")
      })
    );
  });

  it("blocks Twitch platform dashboard claims when retained channel title length does not match the profile", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        destination: {
          platform: "twitch",
          protocol: "rtmps"
        },
        platformPublishing: {
          titleLength: "Release rehearsal".length,
          twitchCategory: "Just Chatting",
          twitchCategoryId: "509658",
          twitchLanguage: "ja"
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
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS platform dashboard proof")
      })
    );
  });

  it("blocks Twitch platform dashboard claims when retained viewer count is invalid", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        destination: {
          platform: "twitch",
          protocol: "rtmps"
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
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS platform dashboard proof")
      })
    );
  });

  it("blocks platform dashboard summary claims when the manifest keeps unhealthy destination state", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              platformPublishingYoutubeHealthIssueCount: 1
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS platform dashboard proof")
      })
    );
  });

  it("blocks platform dashboard summary claims when the manifest freshness age exceeds the release window", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              platformPublishingFreshnessAgeMinutes: 11
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS platform dashboard proof")
      })
    );
  });

  it("blocks first-party platform dashboard manifest rows marked not-applicable", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              platformPublishingFreshnessStatus: "not-applicable",
              platformPublishingFreshnessAgeMinutes: null,
              platformPublishingCheckedAt: ""
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS platform dashboard proof")
      })
    );
  });

  it("blocks platform dashboard summary claims when retained observed dashboard age is inconsistent", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              platformPublishingObservedAgeMinutes: 6
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS platform dashboard proof")
      })
    );
  });

  it("blocks same-run platform ingest claims when the manifest lacks native send proof", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceNativeRuntimeIosPass: false,
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              nativeRuntimeSentVideoFrames: 0
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS same-run platform ingest proof")
      })
    );
  });

  it("blocks platform dashboard summary claims when dashboard timing does not match the retained run", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              platformPublishingCheckedAt: "2026-06-23T10:30:00.000Z",
              platformPublishingFreshnessAgeMinutes: 1
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS platform dashboard proof")
      })
    );
  });

  it("blocks platform dashboard summary claims before same-run ingest when retained observed dashboard age is inconsistent", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({
              devicePlatform: "ios",
              fingerprint: "svr1-ios",
              platformPublishingObservedAgeMinutes: 7
            }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "validation-evidence-manifest-integrity",
        detail: expect.stringContaining("iOS platform dashboard proof")
      })
    );
  });

  it("blocks bundles whose retained runs are not physical-device evidence", () => {
    const bundle = supportBundle({
      summary: {
        validationEvidencePhysicalDeviceAndroidPass: false,
        validationEvidenceRunManifest: [
          manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios" }),
          manifestRun({
            devicePlatform: "android",
            fingerprint: "svr1-android-emulator",
            physicalDevice: false,
            physicalDeviceStatus: "fail"
          })
        ]
      }
    });

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        "validation-evidence-coverage",
        "validation-evidence-manifest-incomplete",
        "validation-evidence-feature-gap"
      ])
    );
    expect(formatCommercialReleaseGate(gate)).toContain("physical device identity");
  });

  it("blocks summary claims backed only by stale or out-of-scope manifest rows", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios-stale", eligible: true, fresh: false }),
            manifestRun({
              devicePlatform: "android",
              fingerprint: "svr1-android-out-of-scope",
              eligible: true,
              matchesScope: false
            })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["validation-evidence-manifest-incomplete", "validation-evidence-manifest-integrity"])
    );
    expect(formatCommercialReleaseGate(gate)).toContain("eligible run count summary=2 manifest=0");
  });

  it("blocks manifest rows that are marked in-scope for a different destination", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios", targetPlatform: "Twitch" }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "validation-evidence-manifest-scope",
          severity: "fail",
          detail: expect.stringContaining("current destination scope YouTube Live/RTMPS")
        })
      ])
    );
  });

  it("blocks manifest rows that are marked in-scope for a different transport", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios", transport: "rtmp" }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "validation-evidence-manifest-scope",
          severity: "fail",
          detail: expect.stringContaining("current destination scope YouTube Live/RTMPS")
        })
      ])
    );
  });

  it("blocks summary feature claims not backed by the latest manifest row", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios" }),
            manifestRun({
              devicePlatform: "android",
              fingerprint: "svr1-android-chat-warn",
              chatReadoutStatus: "warn"
            })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "validation-evidence-manifest-integrity",
          severity: "fail",
          detail: expect.stringContaining("Android spoken chat-readout proof is claimed by summary but not backed")
        })
      ])
    );
  });

  it("blocks hidden same-build summary claims when manifest app builds differ", () => {
    const gate = createCommercialReleaseGate(
      supportBundle({
        summary: {
          validationEvidenceRunManifest: [
            manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios", appBuild: "rc-1" }),
            manifestRun({ devicePlatform: "android", fingerprint: "svr1-android", appBuild: "rc-2" })
          ]
        }
      }),
      { now }
    );

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "validation-evidence-manifest-integrity",
          severity: "fail",
          detail: expect.stringContaining("summary build rc-1 is not backed")
        })
      ])
    );
  });

  it("blocks support bundles that contain unredacted sensitive data", () => {
    const bundle = supportBundle();
    const mutableBundle = bundle as unknown as {
      diagnostics: {
        api: {
          lastError: string;
          streamKey: string;
          youtubeAccessToken: string;
          twitchOauthToken: string;
          serialized: string;
        };
      };
    };
    mutableBundle.diagnostics = {
      api: {
        lastError: "Authorization: Bearer youtube-access-token-secret failed after code=oauth-code-secret",
        streamKey: "rtmp-live-secret-key",
        youtubeAccessToken: "youtube-access-token-secret",
        twitchOauthToken: "twitch-oauth-token-secret",
        serialized: '{"apiKey":"platform-api-key-secret","nestedClientSecret":"client-secret-value"} customOauthToken=custom-oauth-token-secret'
      }
    };

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues.map((issue) => issue.code)).toContain("support-bundle-sensitive-data");
    expect(formatCommercialReleaseGate(gate)).toContain("Support bundle privacy");
  });

  it("blocks support bundles that contain serialized snake_case credential fields", () => {
    const bundle = supportBundle();
    const mutableBundle = bundle as unknown as {
      diagnostics: {
        api: {
          serialized: string;
          formBody: string;
        };
      };
    };
    mutableBundle.diagnostics = {
      api: {
        serialized:
          '{"api_key":"platform-api-key-secret","oauth_token":"platform-oauth-token-secret","auth_token":"platform-auth-token-secret","bearer_token":"platform-bearer-token-secret"}',
        formBody:
          "api_key=form-api-key-secret&oauth_token=form-oauth-token-secret auth_token=form-auth-token-secret bearer_token=form-bearer-token-secret"
      }
    };

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "support-bundle-sensitive-data",
        detail: expect.stringContaining("unredacted token pattern")
      })
    );
  });

  it("blocks support bundles that contain unredacted credential headers", () => {
    const bundle = supportBundle();
    const mutableBundle = bundle as unknown as {
      diagnostics: {
        api: {
          headers: string;
        };
      };
    };
    mutableBundle.diagnostics = {
      api: {
        headers:
          "X-API-Key: support-header-api-key-secret Client-Secret: support-header-client-secret OAuth-Token: support-header-oauth-token"
      }
    };

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "support-bundle-sensitive-data",
        detail: expect.stringContaining("unredacted token pattern")
      })
    );
  });

  it("allows support bundles with redacted sensitive placeholders", () => {
    const bundle = supportBundle();
    const mutableBundle = bundle as unknown as {
      diagnostics: {
        api: {
          lastError: string;
          streamKey: string;
          youtubeAccessToken: string;
          twitchOauthToken: string;
          serialized: string;
        };
      };
    };
    mutableBundle.diagnostics = {
      api: {
        lastError: "Authorization: Bearer [redacted] failed after code=[redacted]",
        streamKey: "[redacted]",
        youtubeAccessToken: "[redacted]",
        twitchOauthToken: "[redacted]",
        serialized: '{"apiKey":"[redacted]","nestedClientSecret":"[redacted]"} customOauthToken=[redacted]'
      }
    };

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("ready");
    expect(gate.canRelease).toBe(true);
    expect(gate.issues.map((issue) => issue.code)).not.toContain("support-bundle-sensitive-data");
  });

  it("blocks support bundles that contain unredacted OAuth device-code evidence", () => {
    const bundle = supportBundle();
    const mutableBundle = bundle as unknown as {
      diagnostics: {
        oauth: {
          lastError: string;
          payload: string;
        };
      };
    };
    mutableBundle.diagnostics = {
      oauth: {
        lastError: "Twitch device OAuth failed with user_code=device-user-secret",
        payload:
          '{"userCode":"camel-user-secret","verificationUriComplete":"https://www.twitch.tv/activate?public=true&device-code=ABCD-EFGH"}'
      }
    };

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues.map((issue) => issue.code)).toContain("support-bundle-sensitive-data");
  });

  it("blocks support bundles that contain unredacted credential-bearing OAuth or webhook URLs", () => {
    const bundle = supportBundle();
    const mutableBundle = bundle as unknown as {
      diagnostics: {
        oauth: {
          callbackUrl: string;
          authorizationUrl: string;
          webhookUrl: string;
        };
      };
    };
    mutableBundle.diagnostics = {
      oauth: {
        callbackUrl: "mobilelivecaster://oauth/youtube?code=oauth-code-secret&state=oauth-state-secret",
        authorizationUrl:
          "https://accounts.google.com/o/oauth2/v2/auth?client_id=yt-client&redirect_uri=com.mobilelivecaster.app%3A%2Foauth%2Fyoutube&response_type=code&state=authorization-state-secret&code_challenge=pkce-challenge-secret&code_challenge_method=S256",
        webhookUrl:
          "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz.ABCDEFGHIJKLMNOPQRSTUVWXYZ_1234567890"
      }
    };

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues.map((issue) => issue.code)).toContain("support-bundle-sensitive-data");
  });

  it("blocks support bundles that contain Twitch IRC oauth tokens or RTMP publish URLs", () => {
    const bundle = supportBundle();
    const mutableBundle = bundle as unknown as {
      diagnostics: {
        ingest: {
          twitchIrc: string;
          publishUrl: string;
        };
      };
    };
    mutableBundle.diagnostics = {
      ingest: {
        twitchIrc: "PASS oauth:token-token-1234",
        publishUrl: "rtmps://a.rtmps.youtube.com/live2/abcd-efgh-ijkl-mnop-qrst"
      }
    };

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "support-bundle-sensitive-data",
        detail: expect.stringContaining("unredacted token pattern")
      })
    );
  });

  it("blocks support bundles that contain structured credential headers", () => {
    const bundle = supportBundle();
    const mutableBundle = bundle as unknown as {
      diagnostics: {
        api: {
          structuredHeaders: string;
        };
      };
    };
    mutableBundle.diagnostics = {
      api: {
        structuredHeaders:
          '{"X-API-Key":"alpha-alpha-alpha-1234"} headers["Client-Secret"] = "bravo-bravo-bravo-1234";'
      }
    };

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "support-bundle-sensitive-data",
        detail: expect.stringContaining("unredacted token pattern")
      })
    );
  });

  it("blocks support bundles that contain high-signal API keys or token shapes", () => {
    const bundle = supportBundle();
    const googleApiKey = ["AI", "za", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa0000"].join("");
    const githubToken = ["gh", "p_", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa0000"].join("");
    const mutableBundle = bundle as unknown as {
      diagnostics: {
        api: {
          keys: string;
        };
      };
    };
    mutableBundle.diagnostics = {
      api: {
        keys: `keys ${googleApiKey} ${githubToken}`
      }
    };

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toContainEqual(
      expect.objectContaining({
        code: "support-bundle-sensitive-data",
        detail: expect.stringContaining("unredacted token pattern")
      })
    );
  });

  it("blocks support bundles that contain private key material", () => {
    const bundle = supportBundle();
    const privateKeyBlock = [
      ["-----BEGIN ", "PRIVATE KEY-----"].join(""),
      "not-a-real-key",
      ["-----END ", "PRIVATE KEY-----"].join("")
    ].join("\n");
    const mutableBundle = bundle as unknown as {
      diagnostics: {
        api: {
          keyBlock: string;
        };
      };
    };
    mutableBundle.diagnostics = {
      api: {
        keyBlock: privateKeyBlock
      }
    };

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues.map((issue) => issue.code)).toContain("support-bundle-sensitive-data");
  });

  it("blocks support bundles that contain unredacted contact details", () => {
    const bundle = supportBundle();
    const mutableBundle = bundle as unknown as {
      diagnostics: {
        chat: {
          lastOverlayText: string;
        };
      };
    };
    mutableBundle.diagnostics = {
      chat: {
        lastOverlayText: "email viewer@example.com phone 090-1234-5678 invite discord.gg/privateRoom"
      }
    };

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "support-bundle-sensitive-data",
          detail: expect.stringContaining("unredacted contact pattern")
        })
      ])
    );
  });

  it("blocks support bundles that contain unredacted protocol-less links without blocking RTMPS endpoints", () => {
    const bundle = supportBundle();
    const mutableBundle = bundle as unknown as {
      diagnostics: {
        destination: {
          ingestEndpoint: string;
        };
        chat: {
          lastOverlayText: string;
        };
      };
    };
    mutableBundle.diagnostics = {
      destination: {
        ingestEndpoint: "rtmps://live.example.com/app"
      },
      chat: {
        lastOverlayText: "shared www.example.org/private and example.tv/show"
      }
    };

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("blocked");
    expect(gate.canRelease).toBe(false);
    expect(gate.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "support-bundle-sensitive-data",
          detail: expect.stringContaining("unredacted protocol-less link pattern")
        })
      ])
    );
  });

  it("allows support bundles that retain RTMPS endpoints without protocol-less private links", () => {
    const bundle = supportBundle();
    const mutableBundle = bundle as unknown as {
      diagnostics: {
        destination: {
          ingestEndpoint: string;
        };
      };
    };
    mutableBundle.diagnostics = {
      destination: {
        ingestEndpoint: "rtmps://live.example.com/app"
      }
    };

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("ready");
    expect(gate.canRelease).toBe(true);
    expect(gate.issues.map((issue) => issue.code)).not.toContain("support-bundle-sensitive-data");
  });

  it("allows retained ingest host fields without allowing protocol-less private paths elsewhere", () => {
    const bundle = supportBundle();
    const mutableBundle = bundle as unknown as {
      target: { host: string };
      profile: { destination: { host: string } };
    };
    mutableBundle.target = { host: "a.rtmps.youtube.com" };
    mutableBundle.profile.destination.host = "a.rtmps.youtube.com";

    const gate = createCommercialReleaseGate(bundle, { now });

    expect(gate.status).toBe("ready");
    expect(gate.canRelease).toBe(true);
    expect(gate.issues.map((issue) => issue.code)).not.toContain("support-bundle-sensitive-data");
  });
});

const supportBundle = ({
  app = {
    name: "MobileLiveCaster" as const,
    reportVersion: 1 as const,
    bundleVersion: 64 as const
  },
  generatedAt = "2026-06-23T11:30:00.000Z",
  destination = {
    platform: "youtube-live" as const,
    protocol: "rtmps"
  },
  androidPublisherMode = "mediacodec" as const,
  evidencePersistence = readyEvidencePersistence(),
  platformPublishing = {},
  summary = {}
}: {
  app?: {
    name: "MobileLiveCaster";
    reportVersion: 1;
    bundleVersion: number;
  };
  generatedAt?: string;
  destination?: {
    platform: SupportBundle["profile"]["destination"]["platform"];
    protocol: SupportBundle["profile"]["destination"]["protocol"];
  };
  androidPublisherMode?: SupportBundle["profile"]["androidPublisherMode"];
  evidencePersistence?: SupportBundle["evidencePersistence"];
  platformPublishing?: Partial<SupportBundle["profile"]["platformPublishing"]>;
  summary?: Partial<SupportBundle["summary"]>;
} = {}): SupportBundle =>
  ({
    app,
    generatedAt,
    evidencePersistence,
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
      androidPublisherMode,
      destination,
      platformPublishing: {
        privacyStatus: "public",
        youtubeBroadcastBoundStreamId: "stream-1",
        titleLength: "Release rehearsal".length,
        twitchCategory: "Just Chatting",
        twitchCategoryId: "509658",
        twitchLanguage: "ja",
        ...platformPublishing
      }
    },
    summary: {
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
      publicLaunchLastConfirmationAt: "2026-06-23T11:29:30.000Z",
      publicLaunchLastConfirmationMessage:
        "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready.",
      sceneFingerprint: "scene2-h11111111-n1-scene-topology1-h741638a5-n2",
      sourceCount: 0,
      visibleSourceCount: 0,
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
      textOverlayLabelSourceCount: 1,
      textOverlaySubtitleSourceCount: 1,
      textOverlayTickerSourceCount: 0,
      textOverlayCaptionSourceCount: 0,
      textOverlaySummary: "2/2 text overlays on program output: 2 manual (2 pinned, 0 timed active, 0 queued) and 0 live-caption sources.",
      textOverlayRecommendation: "Keep text positions, transparency, font size, and outline settings unchanged.",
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
      liveCaptionLanguage: "",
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
      platformPublishingFreshnessCheckedAt: "2026-06-23T11:29:00.000Z",
      platformPublishingFreshnessAgeMinutes: 1,
      platformPublishingFreshnessSummary: "YouTube dashboard status was checked 1 minutes ago.",
      platformPublishingFreshnessRecommendation: "Keep this fresh dashboard snapshot with the release-candidate validation run.",
      validationEvidenceRunManifest: [
        manifestRun({ devicePlatform: "ios", fingerprint: "svr1-ios" }),
        manifestRun({ devicePlatform: "android", fingerprint: "svr1-android" })
      ],
      ...summary
    },
    scene: {
      fingerprint: "scene2-h11111111-n1-scene-topology1-h741638a5-n2",
      sourceTopologyFingerprint: "scene-topology1-h741638a5-n2",
      sourceCounts: { screen: 0, pngtuber: 0, live2d: 0, vrm: 0, image: 0, solid: 0, text: 0, chat: 0, "layered-rig": 0 },
      visibleSourceCount: 0,
      lockedSourceCount: 0,
      live2dSourceCount: 0,
      sources: []
    }
  }) as unknown as SupportBundle;

const addVisibleLive2DSource = (bundle: SupportBundle): void => {
  const sceneFingerprint = "scene2-h22222222-n1-scene-topology1-h58822087-n18";
  bundle.summary.sceneFingerprint = sceneFingerprint;
  bundle.summary.sourceCount = 1;
  bundle.summary.visibleSourceCount = 1;
  bundle.summary.validationEvidenceRunManifest = bundle.summary.validationEvidenceRunManifest.map((run) => ({
    ...run,
    sceneFingerprint
  }));
  bundle.scene.fingerprint = sceneFingerprint;
  bundle.scene.sourceTopologyFingerprint = "scene-topology1-h58822087-n18";
  bundle.scene.sourceCounts.live2d = 1;
  bundle.scene.visibleSourceCount = 1;
  bundle.scene.lockedSourceCount = 0;
  bundle.scene.live2dSourceCount = 1;
  bundle.scene.sources = [
    {
      id: "live2d-visible",
      kind: "live2d",
      name: "Live2D",
      visible: true,
      locked: false,
      blendMode: "normal",
      transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0, opacity: 1 },
      payload: {}
    }
  ];
};

const live2dOnlyAvatarMotionRow = (): Partial<Parameters<typeof manifestRun>[0]> => ({
  faceTrackingPreparedPngTuberCount: 0,
  faceTrackingVisibleVrmCount: 0,
  faceTrackingNativeVrmRendererReady: false
});

// 可視 Live2D 1 件 + text 2 (うち caption 1) + chat 1 を native overlay にする bundle。still image は無い
const live2dSceneBundle = (
  rowOverride: (platform: "ios" | "android") => Partial<Parameters<typeof manifestRun>[0]> = () => ({})
): SupportBundle => {
  const row = (devicePlatform: "ios" | "android") =>
    manifestRun({
      devicePlatform,
      fingerprint: `svr1-${devicePlatform}`,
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
      nativeRuntimeLive2dSourceCount: 1,
      nativeRuntimeLive2dPosePayloadCount: 1,
      nativeRuntimeLive2dActivePoseCount: 1,
      nativeRuntimeLive2dRuntimeStatuses: ["active"],
      ...rowOverride(devicePlatform)
    });
  const bundle = supportBundle({
    summary: {
      nativeCompositionNativeOverlayCount: 4,
      nativeCompositionStillImageOverlayCount: 0,
      validationEvidenceRunManifest: [row("ios"), row("android")]
    }
  });
  addVisibleLive2DSource(bundle);
  return bundle;
};

const sessionDiagnostics = ({
  historySummary = {},
  lastSummary = null
}: {
  historySummary?: Partial<SupportBundle["diagnostics"]["session"]["historySummary"]>;
  lastSummary?: Partial<NonNullable<SupportBundle["diagnostics"]["session"]["lastSummary"]>> | null;
} = {}): SupportBundle["diagnostics"]["session"] =>
  ({
    events: [],
    summaries: [],
    summaryPending: false,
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
      ? ({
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
        } as NonNullable<SupportBundle["diagnostics"]["session"]["lastSummary"]>)
      : null
  }) as SupportBundle["diagnostics"]["session"];

type ValidationManifestRun = SupportBundle["summary"]["validationEvidenceRunManifest"][number];

const manifestRunWithoutRigQuality = (
  patch: Parameters<typeof manifestRun>[0]
): ValidationManifestRun => {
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
    ...run
  } = manifestRun(patch);
  return run as ValidationManifestRun;
};

const manifestRunWithoutFaceLandmarkProof = (
  patch: Parameters<typeof manifestRun>[0]
): ValidationManifestRun => {
  const {
    faceTrackingFaceLandmarkConfidence: _faceTrackingFaceLandmarkConfidence,
    faceTrackingFaceLandmarkReady: _faceTrackingFaceLandmarkReady,
    ...run
  } = manifestRun(patch);
  return run as ValidationManifestRun;
};

const twitchManifestRun = (
  devicePlatform: ValidationManifestRun["devicePlatform"],
  fingerprint: string,
  patch: Partial<Parameters<typeof manifestRun>[0]> = {}
): ValidationManifestRun =>
  manifestRun({
    devicePlatform,
    fingerprint,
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

const manifestRun = ({
  devicePlatform,
  fingerprint,
  createdAt = "2026-06-23T11:00:00.000Z",
  eligible = true,
  result = "pass",
  physicalDevice = true,
  physicalDeviceStatus = "pass",
  fresh = true,
  matchesScope = true,
  appBuild = "rc-1",
  networkProfile = "controlled weak-network throttle 2mbps",
  sceneFingerprint = "scene2-h11111111-n1-scene-topology1-h741638a5-n2",
  targetPlatform = "YouTube Live",
  transport = "rtmps",
  requestedVideoWidth = 1280,
  requestedVideoHeight = 720,
  requestedVideoFps = 30,
  nativeRuntimePlatform,
  nativeRuntimeSessionId = `session-${devicePlatform}`,
  nativeRuntimeSessionStartedAt = "2026-06-23T10:58:00.000Z",
  nativeRuntimeSessionEndedAt = "2026-06-23T11:00:00.000Z",
  androidPublisherMode = devicePlatform === "android" ? "mediacodec" : null,
  nativeRuntimeStatus = "pass",
  nativeRuntimePublisherState = "published",
  nativeRuntimePublisherPublishGeneration = 1,
  nativeRuntimeCurrentPublishVideoFrames = 120,
  nativeRuntimeCurrentPublishAudioFrames = 190,
  nativeRuntimeNetworkReported = false,
  nativeRuntimeNetworkStatus = null,
  nativeRuntimeNetworkTransport = null,
  nativeRuntimeNetworkConstrained = false,
  nativeRuntimeNetworkMetered = false,
  nativeRuntimeNetworkExpensive = false,
  nativeRuntimeNetworkDownstreamKbps = -1,
  nativeRuntimeNetworkUpstreamKbps = -1,
  nativeRuntimeNetworkChangeCount = 0,
  nativeRuntimeNetworkChangedAt = 0,
  nativeRuntimeNetworkSampledAt = 0,
  nativeRuntimeContinuityStatus = "healthy",
  nativeRuntimeVideoStallCount = 0,
  nativeRuntimeAudioStallCount = 0,
  nativeRuntimeMaxVideoStallDurationMs = 0,
  nativeRuntimeMaxAudioStallDurationMs = 0,
  nativeRuntimeAvSyncStatus = "in-sync",
  nativeRuntimeAvSyncSkewMs = 8,
  nativeRuntimeAvSyncMaxAbsSkewMs = 34,
  nativeRuntimeAvSyncSampleCount = 3_600,
  nativeRuntimeAvSyncOutOfSyncSampleCount = 0,
  nativeRuntimeAvSyncIncidentCount = 0,
  nativeRuntimeAvSyncCriticalIncidentCount = 0,
  nativeRuntimeAvSyncMaxConsecutiveOutOfSyncSamples = 0,
  nativeRuntimeVideoEncoderBackend = devicePlatform === "ios" ? "videotoolbox-h264" : "mediacodec-h264",
  nativeRuntimeAudioEncoderBackend = devicePlatform === "ios" ? "audiotoolbox-aac" : "mediacodec-aac",
  nativeRuntimeEncoderProbeStatus = "pass",
  nativeRuntimeEncoderProbeActiveEncoderInstancesVerified = true,
  nativeRuntimeEncoderProbeVideoEncodedOutputCount = 120,
  nativeRuntimeEncoderProbeAudioEncodedOutputCount = 190,
  nativeRuntimeEncoderProbeVideoBackend = devicePlatform === "ios" ? "videotoolbox-h264" : "mediacodec-h264",
  nativeRuntimeEncoderProbeAudioBackend = devicePlatform === "ios" ? "audiotoolbox-aac" : "mediacodec-aac",
  nativeRuntimeEncoderProbeVideoConfigured = true,
  nativeRuntimeEncoderProbeAudioConfigured = true,
  nativeRuntimeEncoderProbeVideoWidth = 1280,
  nativeRuntimeEncoderProbeVideoHeight = 720,
  nativeRuntimeEncoderProbeVideoFps = 30,
  nativeRuntimeEncoderProbeMatchesRequestedOutput = true,
  nativeRuntimeCongested = false,
  nativeRuntimeQueuedItems = 0,
  nativeRuntimeCacheSize = 0,
  nativeRuntimeBitrateAdaptationStatus = "reduced",
  nativeRuntimeControlOwner = "native",
  nativeRuntimeControllerState = "reduced",
  nativeRuntimeBaselineTargetKbps = 3_500,
  nativeRuntimeEffectiveTargetKbps = 2_500,
  nativeRuntimeFloorTargetKbps = 1_200,
  nativeRuntimePendingTargetKbps = 0,
  nativeRuntimeAutomaticReductionCount = 1,
  nativeRuntimeAutomaticRestorationCount = 0,
  nativeRuntimePressureSampleCount = 0,
  nativeRuntimeHealthySampleCount = 0,
  nativeRuntimeCooldownRemainingMs = 0,
  nativeRuntimeRecoveryEligibleInMs = 0,
  nativeRuntimePublishGeneration = 1,
  nativeRuntimeCumulativeReconnectCount = 0,
  nativeRuntimeLastDecisionAt = "2026-06-23T11:00:00.000Z",
  nativeRuntimeLastDecisionReason = "Publisher queue pressure remained elevated.",
  nativeRuntimeInitialVideoBitrateKbps = 3_500,
  nativeRuntimeRequestedVideoBitrateKbps = 2_500,
  nativeRuntimeAppliedVideoBitrateKbps = 2_500,
  nativeRuntimeMinimumAppliedVideoBitrateKbps = 2_500,
  nativeRuntimeLiveVideoBitrateUpdateCount = 1,
  nativeRuntimeLiveVideoBitrateUpdateFailureCount = 0,
  nativeRuntimeLastVideoBitrateUpdateAt = "2026-06-23T11:00:00.000Z",
  nativeRuntimeDroppedVideoFrames = 0,
  nativeRuntimeDroppedAudioFrames = 0,
  nativeRuntimeCompositionStatus = "applied",
  nativeRuntimeCompositionAppliedCount = 4,
  nativeRuntimeCompositionAppliedKinds = ["caption", "chat", "pngtuber", "text"],
  nativeRuntimeCompositionSkippedCount = 0,
  nativeRuntimeCompositionSkippedKinds = [],
  nativeRuntimeSentVideoFrames = 120,
  nativeRuntimeSentAudioFrames = 190,
  nativeRuntimeBytesWritten = 2_200_000,
  nativeRuntimeMicCaptureStatus = devicePlatform === "android" ? "capturing" : null,
  nativeRuntimeMicCaptureBackend = devicePlatform === "android" ? "android-audiorecord-microphone" : null,
  nativeRuntimeMicCaptureSampleRate = devicePlatform === "android" ? 44_100 : 0,
  nativeRuntimeMicCaptureFallbackFrames = 0,
  nativeRuntimeMicCaptureLifecycleEventCount = 0,
  nativeRuntimeMicCaptureRouteChangeCount = 0,
  nativeRuntimeMicCaptureInterruptionCount = 0,
  nativeRuntimeMicCaptureRecoveryCount = 0,
  nativeRuntimeMicCaptureRecoveryFailureCount = 0,
  nativeRuntimeMicCaptureUnrecoveredEventCount = 0,
  nativeRuntimeMicCaptureLastRecoveryReason = "",
  nativeRuntimeMicCaptureLastRecoveryAt = 0,
  nativeRuntimeMicCaptureSuspended = false,
  nativeRuntimePlaybackCaptureStatus = devicePlatform === "android" ? "capturing" : null,
  nativeRuntimePlaybackCaptureBackend = devicePlatform === "android" ? "android-audio-playback-capture" : null,
  nativeRuntimePlaybackCaptureSampleRate = devicePlatform === "android" ? 44_100 : 0,
  nativeRuntimePlaybackCapturedFrames = devicePlatform === "android" ? 132_300 : 0,
  nativeRuntimePlaybackDroppedFrames = 0,
  nativeRuntimePlaybackUnderrunFrames = 0,
  nativeRuntimePlaybackBufferedFrames = 0,
  nativeRuntimePlaybackCaptureLifecycleEventCount = 0,
  nativeRuntimePlaybackCaptureRouteChangeCount = 0,
  nativeRuntimePlaybackCaptureInterruptionCount = 0,
  nativeRuntimePlaybackCaptureRecoveryCount = 0,
  nativeRuntimePlaybackCaptureRecoveryFailureCount = 0,
  nativeRuntimePlaybackCaptureUnrecoveredEventCount = 0,
  nativeRuntimePlaybackCaptureLastRecoveryReason = "",
  nativeRuntimePlaybackCaptureLastRecoveryAt = 0,
  nativeRuntimePlaybackCaptureSuspended = false,
  nativeRuntimeVideoFrameIntervalSampleCount = 119,
  nativeRuntimeVideoFrameIntervalAverageMs = 33.3,
  nativeRuntimeVideoFrameIntervalMaxMs = 42,
  nativeRuntimeVideoFrameIntervalJitterMs = 8.7,
  nativeRuntimeStillImageAssetCount = 1,
  nativeRuntimeStillImageAssetLoadedCount = 1,
  nativeRuntimeStillImageAssetMissingCount = 0,
  nativeRuntimeStillImageAssetDecodedCount = 1,
  nativeRuntimeStillImageAssetDecodedPixelCount = 921_600,
  nativeRuntimeStillImageAssetCompositedCount = 1,
  nativeRuntimeStillImageAssetCompositedPixelCount = 921_600,
  nativeRuntimeCompositorBackend =
    devicePlatform === "android" ? "android-canvas-mediacodec" : "ios-replaykit-coregraphics",
  nativeRuntimeCompositedFrameCount = 120,
  nativeRuntimeDroppedFrameCount = 0,
  nativeRuntimeCompositionFailureCount = 0,
  nativeRuntimeLiveRenderGraphReloadCount = 0,
  nativeRuntimeLiveRenderGraphRejectedUpdateCount = 0,
  nativeRuntimeStillImageAssetAppGroupCount = devicePlatform === "ios" ? 1 : 0,
  nativeRuntimeStillImageAssetAppGroupLoadedCount = devicePlatform === "ios" ? 1 : 0,
  nativeRuntimeStillImageAssetAppGroupDecodedCount = devicePlatform === "ios" ? 1 : 0,
  nativeRuntimeStillImageAssetAppGroupDecodedPixelCount = devicePlatform === "ios" ? 921_600 : 0,
  nativeRuntimeStillImageAssetAppGroupCompositedCount = devicePlatform === "ios" ? 1 : 0,
  nativeRuntimeStillImageAssetAppGroupCompositedPixelCount = devicePlatform === "ios" ? 921_600 : 0,
  nativeRuntimeLive2dSourceCount = 0,
  nativeRuntimeLive2dPosePayloadCount = 0,
  nativeRuntimeLive2dActivePoseCount = 0,
  nativeRuntimeLive2dMissingPoseCount = 0,
  nativeRuntimeLive2dRuntimeStatuses = [],
  nativeRuntimeLive2dRendererStatus = nativeRuntimeLive2dSourceCount > 0 ? "ready" : "not-required",
  nativeRuntimeLive2dRendererBackend =
    nativeRuntimeLive2dSourceCount > 0
      ? devicePlatform === "ios"
        ? "cubism-native-metal"
        : "cubism-native-opengles"
      : "none",
  nativeRuntimeLive2dSdkAvailable = nativeRuntimeLive2dSourceCount > 0,
  nativeRuntimeLive2dSdkCoreVersion = nativeRuntimeLive2dSourceCount > 0 ? 0x05030000 : 0,
  nativeRuntimeLive2dSdkFingerprintVerified = nativeRuntimeLive2dSourceCount > 0,
  nativeRuntimeLive2dSdkMode = nativeRuntimeLive2dSourceCount > 0 ? "release" : "none",
  nativeRuntimeLive2dSdkReleaseTrustVerified = nativeRuntimeLive2dSourceCount > 0,
  nativeRuntimeLive2dModelLoadedCount = nativeRuntimeLive2dSourceCount,
  nativeRuntimeLive2dRenderedSourceCount = nativeRuntimeLive2dSourceCount,
  nativeRuntimeLive2dRenderMissingCount = 0,
  nativeRuntimeLive2dRenderFailureCount = 0,
  nativeRuntimeLive2dRenderAttemptCount = nativeRuntimeLive2dSourceCount > 0 ? 120 : 0,
  nativeRuntimeLive2dRenderSuccessCount = nativeRuntimeLive2dSourceCount > 0 ? 120 : 0,
  nativeRuntimeLive2dRenderedPixelCount = nativeRuntimeLive2dSourceCount > 0 ? 921_600 : 0,
  nativeRuntimeLive2dPoseAppliedSourceCount = nativeRuntimeLive2dSourceCount,
  nativeRuntimeVrmSourceCount = 0,
  nativeRuntimeVrmPosePayloadCount = 0,
  nativeRuntimeVrmActivePoseCount = 0,
  nativeRuntimeVrmMissingPoseCount = 0,
  nativeRuntimeVrmRendererStatus = "not-required",
  nativeRuntimeVrmRendererBackend = "none",
  nativeRuntimeVrmModelLoadedCount = 0,
  nativeRuntimeVrmModelVersions = [],
  nativeRuntimeVrmHumanoidBoneCount = 0,
  nativeRuntimeVrmExpressionCount = 0,
  nativeRuntimeVrmMeshPrimitiveCount = 0,
  nativeRuntimeVrmSkinnedMeshPrimitiveCount = 0,
  nativeRuntimeVrmSkinJointCount = 0,
  nativeRuntimeVrmPositionAccessorCount = 0,
  nativeRuntimeVrmVertexCount = 0,
  nativeRuntimeVrmIndexCount = 0,
  nativeRuntimeVrmBoundsAccessorCount = 0,
  nativeRuntimeVrmSkinningAttributePrimitiveCount = 0,
  nativeRuntimeVrmTrianglePrimitiveCount = 0,
  nativeRuntimeVrmUnsupportedPrimitiveModeCount = 0,
  nativeRuntimeVrmNormalAccessorCount = 0,
  nativeRuntimeVrmTexcoordAccessorCount = 0,
  nativeRuntimeVrmMorphTargetCount = 0,
  nativeRuntimeVrmMaterialCount = 0,
  nativeRuntimeVrmTextureCount = 0,
  nativeRuntimeVrmImageCount = 0,
  nativeRuntimeVrmUnsupportedImageMimeCount = 0,
  nativeRuntimeVrmTransparentMaterialCount = 0,
  nativeRuntimeVrmPoseBoneCount = 0,
  nativeRuntimeVrmPoseBoneAppliedCount = 0,
  nativeRuntimeVrmPoseBoneUnsupportedCount = 0,
  nativeRuntimeVrmPoseExpressionCount = 0,
  nativeRuntimeVrmPoseExpressionAppliedCount = 0,
  nativeRuntimeVrmPoseExpressionUnsupportedCount = 0,
  nativeRuntimeVrmRenderedSourceCount = 0,
  nativeRuntimeVrmRenderMissingCount = 0,
  nativeRuntimeVrmRenderFailureCount = 0,
  nativeRuntimeVrmRenderAttemptCount = 0,
  nativeRuntimeVrmRenderSuccessCount = 0,
  nativeRuntimeVrmRenderFailureAttemptCount = 0,
  nativeRuntimeVrmRenderCoalescedRequestCount = 0,
  nativeRuntimeVrmLastRenderDurationMs = 0,
  nativeRuntimeVrmMaxRenderDurationMs = 0,
  nativeRuntimeVrmLastRenderFailureCode = "none",
  monitorHoldStatus = "pass",
  monitorHoldSampleCount = 180,
  monitorHoldDurationSeconds = 1800,
  monitorHoldStability = "stable",
  monitorHoldAverageBitrateKbps = 4_400,
  monitorHoldMinimumBitrateKbps = 4_100,
  monitorHoldAverageFps = 29.8,
  monitorHoldMinimumFps = 29.2,
  monitorHoldDroppedFrameIncrease = 0,
  monitorHoldObservedReconnectAttempts = 0,
  faceTrackingStatus = "pass",
  faceTrackingRuntimeFresh = true,
  faceTrackingRuntimeAgeMs = 120,
  faceTrackingFaceLandmarkConfidence = 0.82,
  faceTrackingFaceLandmarkReady = true,
  faceTrackingLandmarkMotionScale = 0.892,
  faceTrackingFaceControlScale = 0.892,
  faceTrackingPreparedPngTuberCount = 1,
  faceTrackingVisibleVrmCount = 0,
  faceTrackingNativeVrmRendererReady = false,
  faceTrackingActiveMotionCount = 1,
  faceTrackingRigIssueCount = 0,
  faceTrackingRigQualityScore = 100,
  faceTrackingRigQualityGrade = "ready",
  faceTrackingRigPartSeparationScore = 100,
  faceTrackingRigDepthContinuityScore = 100,
  faceTrackingRigSemanticSegmentScore = 100,
  faceTrackingRigEyeMouthSegmentScore = 100,
  faceTrackingRigHorizontalAnchorScore = 100,
  faceTrackingRigHighFidelityScore = 100,
  faceTrackingRigHighFidelityGrade = "ready",
  audioStatus = "pass",
  audioMicExpected = true,
  audioMicActivityStatus = "pass",
  audioMicActivitySource = "native-pcm",
  audioMicActivityObservationCount = 3,
  audioMicActivityPeakLevel = 0.2,
  audioMicActivityActivePercent = 100,
  audioMicActivitySessionId = nativeRuntimeSessionId,
  audioMicActivityObservedAt = nativeRuntimeSessionEndedAt,
  audioMicActivitySessionStartedAt = nativeRuntimeSessionStartedAt,
  audioMicActivitySessionEndedAt = nativeRuntimeSessionEndedAt,
  audioMicActivityFreshAtEnd = true,
  audioOutputRoute = "wired-headphones",
  audioMonitorHeadphonesOnly = true,
  audioNativeMonitorRoute = "wired-headphones",
  audioNativeMonitorRouteMatchesOutput = true,
  audioNativeMonitorHeadphonesConnected = true,
  audioNativeMonitorWrittenFrames = 24_576,
  audioNativeMonitorDroppedFrames = 0,
  audioNativeMonitorWrittenBuffers = 48,
  audioNativeMonitorDroppedBuffers = 0,
  audioNativeMonitorRunning = true,
  audioMonitorRecoveryCount = 0,
  audioMonitorRecoveryFailureCount = 0,
  audioMonitorLastRecoveryReason = "",
  audioMonitorSuspended = false,
  audioMonitorLatencyStatus = "pass",
  audioMonitorLatencyMs = 92,
  audioMonitorLatencyBudgetMs = 180,
  audioMonitorLatencySource = "native-route-monitor",
  audioMonitorTuningNote = "Wired monitor route measured under release load.",
  audioBluetoothRoute = false,
  audioBluetoothTuningReviewed = false,
  chatReadoutStatus = "pass",
  chatReadoutPlatformChatEnabled = true,
  chatReadoutReaderEnabled = true,
  chatReadoutConnectionPhase = "connected",
  chatReadoutConnectionLabel = "Connected",
  chatReadoutConnectionMessage = "YouTube Live chat is connected.",
  chatReadoutSpokenMessageCount = 1,
  chatReadoutSpeechFailureCount = 0,
  qualityAutomationStatus = "pass",
  qualityAutomationLiveUpdateCount = 1,
  qualityAutomationNextTargetCount = 0,
  qualityAutomationFailureCount = 0,
  platformPublishingPlatform = "youtube-live",
  platformPublishingStatus = "pass",
  platformPublishingFreshnessStatus = "fresh",
  platformPublishingCheckedAt = "2026-06-23T10:59:00.000Z",
  platformPublishingFreshnessAgeMinutes = 1,
  platformPublishingObservedAgeMinutes = 1,
  platformPublishingYoutubeHasBroadcastId = true,
  platformPublishingYoutubeHasStreamId = true,
  platformPublishingYoutubeBroadcastStatus = "live",
  platformPublishingYoutubeBoundStreamId = "stream-1",
  platformPublishingYoutubeBroadcastPrivacyStatus = "public",
  platformPublishingYoutubeStreamStatus = "active",
  platformPublishingYoutubeHealthStatus = "ok",
  platformPublishingYoutubeHealthIssueCount = 0,
  platformPublishingTwitchLiveStatus = "",
  platformPublishingTwitchStartedAt = "",
  platformPublishingTwitchHasCategoryId = false,
  platformPublishingTwitchChannelTitle = "",
  platformPublishingTwitchChannelCategory = "",
  platformPublishingTwitchChannelCategoryId = "",
  platformPublishingTwitchChannelLanguage = "",
  platformPublishingTwitchViewerCount = 0
}: {
  devicePlatform: "ios" | "android";
  fingerprint: string;
  createdAt?: ValidationManifestRun["createdAt"];
  eligible?: ValidationManifestRun["eligible"];
  result?: ValidationManifestRun["result"];
  physicalDevice?: ValidationManifestRun["physicalDevice"];
  physicalDeviceStatus?: ValidationManifestRun["physicalDeviceStatus"];
  fresh?: ValidationManifestRun["fresh"];
  matchesScope?: ValidationManifestRun["matchesScope"];
  appBuild?: ValidationManifestRun["appBuild"];
  networkProfile?: ValidationManifestRun["networkProfile"];
  sceneFingerprint?: ValidationManifestRun["sceneFingerprint"];
  targetPlatform?: ValidationManifestRun["targetPlatform"];
  transport?: ValidationManifestRun["transport"];
  requestedVideoWidth?: ValidationManifestRun["requestedVideoWidth"];
  requestedVideoHeight?: ValidationManifestRun["requestedVideoHeight"];
  requestedVideoFps?: ValidationManifestRun["requestedVideoFps"];
  nativeRuntimeContinuityStatus?: ValidationManifestRun["nativeRuntimeContinuityStatus"];
  nativeRuntimeVideoStallCount?: ValidationManifestRun["nativeRuntimeVideoStallCount"];
  nativeRuntimeAudioStallCount?: ValidationManifestRun["nativeRuntimeAudioStallCount"];
  nativeRuntimeMaxVideoStallDurationMs?: ValidationManifestRun["nativeRuntimeMaxVideoStallDurationMs"];
  nativeRuntimeMaxAudioStallDurationMs?: ValidationManifestRun["nativeRuntimeMaxAudioStallDurationMs"];
  nativeRuntimeAvSyncStatus?: ValidationManifestRun["nativeRuntimeAvSyncStatus"];
  nativeRuntimeAvSyncSkewMs?: ValidationManifestRun["nativeRuntimeAvSyncSkewMs"];
  nativeRuntimeAvSyncMaxAbsSkewMs?: ValidationManifestRun["nativeRuntimeAvSyncMaxAbsSkewMs"];
  nativeRuntimeAvSyncSampleCount?: ValidationManifestRun["nativeRuntimeAvSyncSampleCount"];
  nativeRuntimeAvSyncOutOfSyncSampleCount?: ValidationManifestRun["nativeRuntimeAvSyncOutOfSyncSampleCount"];
  nativeRuntimeAvSyncIncidentCount?: ValidationManifestRun["nativeRuntimeAvSyncIncidentCount"];
  nativeRuntimeAvSyncCriticalIncidentCount?: ValidationManifestRun["nativeRuntimeAvSyncCriticalIncidentCount"];
  nativeRuntimeAvSyncMaxConsecutiveOutOfSyncSamples?: ValidationManifestRun["nativeRuntimeAvSyncMaxConsecutiveOutOfSyncSamples"];
  nativeRuntimePlatform?: ValidationManifestRun["nativeRuntimePlatform"];
  nativeRuntimeSessionId?: ValidationManifestRun["nativeRuntimeSessionId"];
  nativeRuntimeSessionStartedAt?: ValidationManifestRun["nativeRuntimeSessionStartedAt"];
  nativeRuntimeSessionEndedAt?: ValidationManifestRun["nativeRuntimeSessionEndedAt"];
  androidPublisherMode?: ValidationManifestRun["androidPublisherMode"];
  nativeRuntimeStatus?: ValidationManifestRun["nativeRuntimeStatus"];
  nativeRuntimePublisherState?: ValidationManifestRun["nativeRuntimePublisherState"];
  nativeRuntimePublisherPublishGeneration?: ValidationManifestRun["nativeRuntimePublisherPublishGeneration"];
  nativeRuntimeCurrentPublishVideoFrames?: ValidationManifestRun["nativeRuntimeCurrentPublishVideoFrames"];
  nativeRuntimeCurrentPublishAudioFrames?: ValidationManifestRun["nativeRuntimeCurrentPublishAudioFrames"];
  nativeRuntimeNetworkReported?: ValidationManifestRun["nativeRuntimeNetworkReported"];
  nativeRuntimeNetworkStatus?: ValidationManifestRun["nativeRuntimeNetworkStatus"];
  nativeRuntimeNetworkTransport?: ValidationManifestRun["nativeRuntimeNetworkTransport"];
  nativeRuntimeNetworkConstrained?: ValidationManifestRun["nativeRuntimeNetworkConstrained"];
  nativeRuntimeNetworkMetered?: ValidationManifestRun["nativeRuntimeNetworkMetered"];
  nativeRuntimeNetworkExpensive?: ValidationManifestRun["nativeRuntimeNetworkExpensive"];
  nativeRuntimeNetworkDownstreamKbps?: ValidationManifestRun["nativeRuntimeNetworkDownstreamKbps"];
  nativeRuntimeNetworkUpstreamKbps?: ValidationManifestRun["nativeRuntimeNetworkUpstreamKbps"];
  nativeRuntimeNetworkChangeCount?: ValidationManifestRun["nativeRuntimeNetworkChangeCount"];
  nativeRuntimeNetworkChangedAt?: ValidationManifestRun["nativeRuntimeNetworkChangedAt"];
  nativeRuntimeNetworkSampledAt?: ValidationManifestRun["nativeRuntimeNetworkSampledAt"];
  nativeRuntimeVideoEncoderBackend?: ValidationManifestRun["nativeRuntimeVideoEncoderBackend"];
  nativeRuntimeAudioEncoderBackend?: ValidationManifestRun["nativeRuntimeAudioEncoderBackend"];
  nativeRuntimeEncoderProbeStatus?: ValidationManifestRun["nativeRuntimeEncoderProbeStatus"];
  nativeRuntimeEncoderProbeActiveEncoderInstancesVerified?: ValidationManifestRun["nativeRuntimeEncoderProbeActiveEncoderInstancesVerified"];
  nativeRuntimeEncoderProbeVideoEncodedOutputCount?: ValidationManifestRun["nativeRuntimeEncoderProbeVideoEncodedOutputCount"];
  nativeRuntimeEncoderProbeAudioEncodedOutputCount?: ValidationManifestRun["nativeRuntimeEncoderProbeAudioEncodedOutputCount"];
  nativeRuntimeEncoderProbeVideoBackend?: ValidationManifestRun["nativeRuntimeEncoderProbeVideoBackend"];
  nativeRuntimeEncoderProbeAudioBackend?: ValidationManifestRun["nativeRuntimeEncoderProbeAudioBackend"];
  nativeRuntimeEncoderProbeVideoConfigured?: ValidationManifestRun["nativeRuntimeEncoderProbeVideoConfigured"];
  nativeRuntimeEncoderProbeAudioConfigured?: ValidationManifestRun["nativeRuntimeEncoderProbeAudioConfigured"];
  nativeRuntimeEncoderProbeVideoWidth?: ValidationManifestRun["nativeRuntimeEncoderProbeVideoWidth"];
  nativeRuntimeEncoderProbeVideoHeight?: ValidationManifestRun["nativeRuntimeEncoderProbeVideoHeight"];
  nativeRuntimeEncoderProbeVideoFps?: ValidationManifestRun["nativeRuntimeEncoderProbeVideoFps"];
  nativeRuntimeEncoderProbeMatchesRequestedOutput?: ValidationManifestRun["nativeRuntimeEncoderProbeMatchesRequestedOutput"];
  nativeRuntimeCongested?: ValidationManifestRun["nativeRuntimeCongested"];
  nativeRuntimeQueuedItems?: ValidationManifestRun["nativeRuntimeQueuedItems"];
  nativeRuntimeCacheSize?: ValidationManifestRun["nativeRuntimeCacheSize"];
  nativeRuntimeBitrateAdaptationStatus?: ValidationManifestRun["nativeRuntimeBitrateAdaptationStatus"];
  nativeRuntimeControlOwner?: ValidationManifestRun["nativeRuntimeControlOwner"];
  nativeRuntimeControllerState?: ValidationManifestRun["nativeRuntimeControllerState"];
  nativeRuntimeBaselineTargetKbps?: ValidationManifestRun["nativeRuntimeBaselineTargetKbps"];
  nativeRuntimeEffectiveTargetKbps?: ValidationManifestRun["nativeRuntimeEffectiveTargetKbps"];
  nativeRuntimeFloorTargetKbps?: ValidationManifestRun["nativeRuntimeFloorTargetKbps"];
  nativeRuntimePendingTargetKbps?: ValidationManifestRun["nativeRuntimePendingTargetKbps"];
  nativeRuntimeAutomaticReductionCount?: ValidationManifestRun["nativeRuntimeAutomaticReductionCount"];
  nativeRuntimeAutomaticRestorationCount?: ValidationManifestRun["nativeRuntimeAutomaticRestorationCount"];
  nativeRuntimePressureSampleCount?: ValidationManifestRun["nativeRuntimePressureSampleCount"];
  nativeRuntimeHealthySampleCount?: ValidationManifestRun["nativeRuntimeHealthySampleCount"];
  nativeRuntimeCooldownRemainingMs?: ValidationManifestRun["nativeRuntimeCooldownRemainingMs"];
  nativeRuntimeRecoveryEligibleInMs?: ValidationManifestRun["nativeRuntimeRecoveryEligibleInMs"];
  nativeRuntimePublishGeneration?: ValidationManifestRun["nativeRuntimePublishGeneration"];
  nativeRuntimeCumulativeReconnectCount?: ValidationManifestRun["nativeRuntimeCumulativeReconnectCount"];
  nativeRuntimeLastDecisionAt?: ValidationManifestRun["nativeRuntimeLastDecisionAt"];
  nativeRuntimeLastDecisionReason?: ValidationManifestRun["nativeRuntimeLastDecisionReason"];
  nativeRuntimeInitialVideoBitrateKbps?: ValidationManifestRun["nativeRuntimeInitialVideoBitrateKbps"];
  nativeRuntimeRequestedVideoBitrateKbps?: ValidationManifestRun["nativeRuntimeRequestedVideoBitrateKbps"];
  nativeRuntimeAppliedVideoBitrateKbps?: ValidationManifestRun["nativeRuntimeAppliedVideoBitrateKbps"];
  nativeRuntimeMinimumAppliedVideoBitrateKbps?: ValidationManifestRun["nativeRuntimeMinimumAppliedVideoBitrateKbps"];
  nativeRuntimeLiveVideoBitrateUpdateCount?: ValidationManifestRun["nativeRuntimeLiveVideoBitrateUpdateCount"];
  nativeRuntimeLiveVideoBitrateUpdateFailureCount?: ValidationManifestRun["nativeRuntimeLiveVideoBitrateUpdateFailureCount"];
  nativeRuntimeLastVideoBitrateUpdateAt?: ValidationManifestRun["nativeRuntimeLastVideoBitrateUpdateAt"];
  nativeRuntimeDroppedVideoFrames?: ValidationManifestRun["nativeRuntimeDroppedVideoFrames"];
  nativeRuntimeDroppedAudioFrames?: ValidationManifestRun["nativeRuntimeDroppedAudioFrames"];
  nativeRuntimeCompositionStatus?: ValidationManifestRun["nativeRuntimeCompositionStatus"];
  nativeRuntimeCompositionAppliedCount?: ValidationManifestRun["nativeRuntimeCompositionAppliedCount"];
  nativeRuntimeCompositionAppliedKinds?: ValidationManifestRun["nativeRuntimeCompositionAppliedKinds"];
  nativeRuntimeCompositionSkippedCount?: ValidationManifestRun["nativeRuntimeCompositionSkippedCount"];
  nativeRuntimeCompositionSkippedKinds?: ValidationManifestRun["nativeRuntimeCompositionSkippedKinds"];
  nativeRuntimeSentVideoFrames?: ValidationManifestRun["nativeRuntimeSentVideoFrames"];
  nativeRuntimeSentAudioFrames?: ValidationManifestRun["nativeRuntimeSentAudioFrames"];
  nativeRuntimeBytesWritten?: ValidationManifestRun["nativeRuntimeBytesWritten"];
  nativeRuntimeMicCaptureStatus?: ValidationManifestRun["nativeRuntimeMicCaptureStatus"];
  nativeRuntimeMicCaptureBackend?: ValidationManifestRun["nativeRuntimeMicCaptureBackend"];
  nativeRuntimeMicCaptureSampleRate?: ValidationManifestRun["nativeRuntimeMicCaptureSampleRate"];
  nativeRuntimeMicCaptureFallbackFrames?: ValidationManifestRun["nativeRuntimeMicCaptureFallbackFrames"];
  nativeRuntimeMicCaptureLifecycleEventCount?: ValidationManifestRun["nativeRuntimeMicCaptureLifecycleEventCount"];
  nativeRuntimeMicCaptureRouteChangeCount?: ValidationManifestRun["nativeRuntimeMicCaptureRouteChangeCount"];
  nativeRuntimeMicCaptureInterruptionCount?: ValidationManifestRun["nativeRuntimeMicCaptureInterruptionCount"];
  nativeRuntimeMicCaptureRecoveryCount?: ValidationManifestRun["nativeRuntimeMicCaptureRecoveryCount"];
  nativeRuntimeMicCaptureRecoveryFailureCount?: ValidationManifestRun["nativeRuntimeMicCaptureRecoveryFailureCount"];
  nativeRuntimeMicCaptureUnrecoveredEventCount?: ValidationManifestRun["nativeRuntimeMicCaptureUnrecoveredEventCount"];
  nativeRuntimeMicCaptureLastRecoveryReason?: ValidationManifestRun["nativeRuntimeMicCaptureLastRecoveryReason"];
  nativeRuntimeMicCaptureLastRecoveryAt?: ValidationManifestRun["nativeRuntimeMicCaptureLastRecoveryAt"];
  nativeRuntimeMicCaptureSuspended?: ValidationManifestRun["nativeRuntimeMicCaptureSuspended"];
  nativeRuntimePlaybackCaptureStatus?: ValidationManifestRun["nativeRuntimePlaybackCaptureStatus"];
  nativeRuntimePlaybackCaptureBackend?: ValidationManifestRun["nativeRuntimePlaybackCaptureBackend"];
  nativeRuntimePlaybackCaptureSampleRate?: ValidationManifestRun["nativeRuntimePlaybackCaptureSampleRate"];
  nativeRuntimePlaybackCapturedFrames?: ValidationManifestRun["nativeRuntimePlaybackCapturedFrames"];
  nativeRuntimePlaybackDroppedFrames?: ValidationManifestRun["nativeRuntimePlaybackDroppedFrames"];
  nativeRuntimePlaybackUnderrunFrames?: ValidationManifestRun["nativeRuntimePlaybackUnderrunFrames"];
  nativeRuntimePlaybackBufferedFrames?: ValidationManifestRun["nativeRuntimePlaybackBufferedFrames"];
  nativeRuntimePlaybackCaptureLifecycleEventCount?: ValidationManifestRun["nativeRuntimePlaybackCaptureLifecycleEventCount"];
  nativeRuntimePlaybackCaptureRouteChangeCount?: ValidationManifestRun["nativeRuntimePlaybackCaptureRouteChangeCount"];
  nativeRuntimePlaybackCaptureInterruptionCount?: ValidationManifestRun["nativeRuntimePlaybackCaptureInterruptionCount"];
  nativeRuntimePlaybackCaptureRecoveryCount?: ValidationManifestRun["nativeRuntimePlaybackCaptureRecoveryCount"];
  nativeRuntimePlaybackCaptureRecoveryFailureCount?: ValidationManifestRun["nativeRuntimePlaybackCaptureRecoveryFailureCount"];
  nativeRuntimePlaybackCaptureUnrecoveredEventCount?: ValidationManifestRun["nativeRuntimePlaybackCaptureUnrecoveredEventCount"];
  nativeRuntimePlaybackCaptureLastRecoveryReason?: ValidationManifestRun["nativeRuntimePlaybackCaptureLastRecoveryReason"];
  nativeRuntimePlaybackCaptureLastRecoveryAt?: ValidationManifestRun["nativeRuntimePlaybackCaptureLastRecoveryAt"];
  nativeRuntimePlaybackCaptureSuspended?: ValidationManifestRun["nativeRuntimePlaybackCaptureSuspended"];
  nativeRuntimeVideoFrameIntervalSampleCount?: ValidationManifestRun["nativeRuntimeVideoFrameIntervalSampleCount"];
  nativeRuntimeVideoFrameIntervalAverageMs?: ValidationManifestRun["nativeRuntimeVideoFrameIntervalAverageMs"];
  nativeRuntimeVideoFrameIntervalMaxMs?: ValidationManifestRun["nativeRuntimeVideoFrameIntervalMaxMs"];
  nativeRuntimeVideoFrameIntervalJitterMs?: ValidationManifestRun["nativeRuntimeVideoFrameIntervalJitterMs"];
  nativeRuntimeStillImageAssetCount?: ValidationManifestRun["nativeRuntimeStillImageAssetCount"];
  nativeRuntimeStillImageAssetLoadedCount?: ValidationManifestRun["nativeRuntimeStillImageAssetLoadedCount"];
  nativeRuntimeStillImageAssetMissingCount?: ValidationManifestRun["nativeRuntimeStillImageAssetMissingCount"];
  nativeRuntimeStillImageAssetDecodedCount?: ValidationManifestRun["nativeRuntimeStillImageAssetDecodedCount"];
  nativeRuntimeStillImageAssetDecodedPixelCount?: ValidationManifestRun["nativeRuntimeStillImageAssetDecodedPixelCount"];
  nativeRuntimeStillImageAssetCompositedCount?: ValidationManifestRun["nativeRuntimeStillImageAssetCompositedCount"];
  nativeRuntimeStillImageAssetCompositedPixelCount?: ValidationManifestRun["nativeRuntimeStillImageAssetCompositedPixelCount"];
  nativeRuntimeCompositorBackend?: ValidationManifestRun["nativeRuntimeCompositorBackend"];
  nativeRuntimeCompositedFrameCount?: ValidationManifestRun["nativeRuntimeCompositedFrameCount"];
  nativeRuntimeDroppedFrameCount?: ValidationManifestRun["nativeRuntimeDroppedFrameCount"];
  nativeRuntimeCompositionFailureCount?: ValidationManifestRun["nativeRuntimeCompositionFailureCount"];
  nativeRuntimeLiveRenderGraphReloadCount?: ValidationManifestRun["nativeRuntimeLiveRenderGraphReloadCount"];
  nativeRuntimeLiveRenderGraphRejectedUpdateCount?: ValidationManifestRun["nativeRuntimeLiveRenderGraphRejectedUpdateCount"];
  nativeRuntimeStillImageAssetAppGroupCount?: ValidationManifestRun["nativeRuntimeStillImageAssetAppGroupCount"];
  nativeRuntimeStillImageAssetAppGroupLoadedCount?: ValidationManifestRun["nativeRuntimeStillImageAssetAppGroupLoadedCount"];
  nativeRuntimeStillImageAssetAppGroupDecodedCount?: ValidationManifestRun["nativeRuntimeStillImageAssetAppGroupDecodedCount"];
  nativeRuntimeStillImageAssetAppGroupDecodedPixelCount?: ValidationManifestRun["nativeRuntimeStillImageAssetAppGroupDecodedPixelCount"];
  nativeRuntimeStillImageAssetAppGroupCompositedCount?: ValidationManifestRun["nativeRuntimeStillImageAssetAppGroupCompositedCount"];
  nativeRuntimeStillImageAssetAppGroupCompositedPixelCount?: ValidationManifestRun["nativeRuntimeStillImageAssetAppGroupCompositedPixelCount"];
  nativeRuntimeLive2dSourceCount?: ValidationManifestRun["nativeRuntimeLive2dSourceCount"];
  nativeRuntimeLive2dPosePayloadCount?: ValidationManifestRun["nativeRuntimeLive2dPosePayloadCount"];
  nativeRuntimeLive2dActivePoseCount?: ValidationManifestRun["nativeRuntimeLive2dActivePoseCount"];
  nativeRuntimeLive2dMissingPoseCount?: ValidationManifestRun["nativeRuntimeLive2dMissingPoseCount"];
  nativeRuntimeLive2dRuntimeStatuses?: ValidationManifestRun["nativeRuntimeLive2dRuntimeStatuses"];
  nativeRuntimeLive2dRendererStatus?: ValidationManifestRun["nativeRuntimeLive2dRendererStatus"];
  nativeRuntimeLive2dRendererBackend?: ValidationManifestRun["nativeRuntimeLive2dRendererBackend"];
  nativeRuntimeLive2dSdkAvailable?: ValidationManifestRun["nativeRuntimeLive2dSdkAvailable"];
  nativeRuntimeLive2dSdkCoreVersion?: ValidationManifestRun["nativeRuntimeLive2dSdkCoreVersion"];
  nativeRuntimeLive2dSdkFingerprintVerified?: ValidationManifestRun["nativeRuntimeLive2dSdkFingerprintVerified"];
  nativeRuntimeLive2dSdkMode?: ValidationManifestRun["nativeRuntimeLive2dSdkMode"];
  nativeRuntimeLive2dSdkReleaseTrustVerified?: ValidationManifestRun["nativeRuntimeLive2dSdkReleaseTrustVerified"];
  nativeRuntimeLive2dModelLoadedCount?: ValidationManifestRun["nativeRuntimeLive2dModelLoadedCount"];
  nativeRuntimeLive2dRenderedSourceCount?: ValidationManifestRun["nativeRuntimeLive2dRenderedSourceCount"];
  nativeRuntimeLive2dRenderMissingCount?: ValidationManifestRun["nativeRuntimeLive2dRenderMissingCount"];
  nativeRuntimeLive2dRenderFailureCount?: ValidationManifestRun["nativeRuntimeLive2dRenderFailureCount"];
  nativeRuntimeLive2dRenderAttemptCount?: ValidationManifestRun["nativeRuntimeLive2dRenderAttemptCount"];
  nativeRuntimeLive2dRenderSuccessCount?: ValidationManifestRun["nativeRuntimeLive2dRenderSuccessCount"];
  nativeRuntimeLive2dRenderedPixelCount?: ValidationManifestRun["nativeRuntimeLive2dRenderedPixelCount"];
  nativeRuntimeLive2dPoseAppliedSourceCount?: ValidationManifestRun["nativeRuntimeLive2dPoseAppliedSourceCount"];
  nativeRuntimeVrmSourceCount?: ValidationManifestRun["nativeRuntimeVrmSourceCount"];
  nativeRuntimeVrmPosePayloadCount?: ValidationManifestRun["nativeRuntimeVrmPosePayloadCount"];
  nativeRuntimeVrmActivePoseCount?: ValidationManifestRun["nativeRuntimeVrmActivePoseCount"];
  nativeRuntimeVrmMissingPoseCount?: ValidationManifestRun["nativeRuntimeVrmMissingPoseCount"];
  nativeRuntimeVrmRendererStatus?: ValidationManifestRun["nativeRuntimeVrmRendererStatus"];
  nativeRuntimeVrmRendererBackend?: ValidationManifestRun["nativeRuntimeVrmRendererBackend"];
  nativeRuntimeVrmModelLoadedCount?: ValidationManifestRun["nativeRuntimeVrmModelLoadedCount"];
  nativeRuntimeVrmModelVersions?: ValidationManifestRun["nativeRuntimeVrmModelVersions"];
  nativeRuntimeVrmHumanoidBoneCount?: ValidationManifestRun["nativeRuntimeVrmHumanoidBoneCount"];
  nativeRuntimeVrmExpressionCount?: ValidationManifestRun["nativeRuntimeVrmExpressionCount"];
  nativeRuntimeVrmMeshPrimitiveCount?: ValidationManifestRun["nativeRuntimeVrmMeshPrimitiveCount"];
  nativeRuntimeVrmSkinnedMeshPrimitiveCount?: ValidationManifestRun["nativeRuntimeVrmSkinnedMeshPrimitiveCount"];
  nativeRuntimeVrmSkinJointCount?: ValidationManifestRun["nativeRuntimeVrmSkinJointCount"];
  nativeRuntimeVrmPositionAccessorCount?: ValidationManifestRun["nativeRuntimeVrmPositionAccessorCount"];
  nativeRuntimeVrmVertexCount?: ValidationManifestRun["nativeRuntimeVrmVertexCount"];
  nativeRuntimeVrmIndexCount?: ValidationManifestRun["nativeRuntimeVrmIndexCount"];
  nativeRuntimeVrmBoundsAccessorCount?: ValidationManifestRun["nativeRuntimeVrmBoundsAccessorCount"];
  nativeRuntimeVrmSkinningAttributePrimitiveCount?: ValidationManifestRun["nativeRuntimeVrmSkinningAttributePrimitiveCount"];
  nativeRuntimeVrmTrianglePrimitiveCount?: ValidationManifestRun["nativeRuntimeVrmTrianglePrimitiveCount"];
  nativeRuntimeVrmUnsupportedPrimitiveModeCount?: ValidationManifestRun["nativeRuntimeVrmUnsupportedPrimitiveModeCount"];
  nativeRuntimeVrmNormalAccessorCount?: ValidationManifestRun["nativeRuntimeVrmNormalAccessorCount"];
  nativeRuntimeVrmTexcoordAccessorCount?: ValidationManifestRun["nativeRuntimeVrmTexcoordAccessorCount"];
  nativeRuntimeVrmMorphTargetCount?: ValidationManifestRun["nativeRuntimeVrmMorphTargetCount"];
  nativeRuntimeVrmMaterialCount?: ValidationManifestRun["nativeRuntimeVrmMaterialCount"];
  nativeRuntimeVrmTextureCount?: ValidationManifestRun["nativeRuntimeVrmTextureCount"];
  nativeRuntimeVrmImageCount?: ValidationManifestRun["nativeRuntimeVrmImageCount"];
  nativeRuntimeVrmUnsupportedImageMimeCount?: ValidationManifestRun["nativeRuntimeVrmUnsupportedImageMimeCount"];
  nativeRuntimeVrmTransparentMaterialCount?: ValidationManifestRun["nativeRuntimeVrmTransparentMaterialCount"];
  nativeRuntimeVrmPoseBoneCount?: ValidationManifestRun["nativeRuntimeVrmPoseBoneCount"];
  nativeRuntimeVrmPoseBoneAppliedCount?: ValidationManifestRun["nativeRuntimeVrmPoseBoneAppliedCount"];
  nativeRuntimeVrmPoseBoneUnsupportedCount?: ValidationManifestRun["nativeRuntimeVrmPoseBoneUnsupportedCount"];
  nativeRuntimeVrmPoseExpressionCount?: ValidationManifestRun["nativeRuntimeVrmPoseExpressionCount"];
  nativeRuntimeVrmPoseExpressionAppliedCount?: ValidationManifestRun["nativeRuntimeVrmPoseExpressionAppliedCount"];
  nativeRuntimeVrmPoseExpressionUnsupportedCount?: ValidationManifestRun["nativeRuntimeVrmPoseExpressionUnsupportedCount"];
  nativeRuntimeVrmRenderedSourceCount?: ValidationManifestRun["nativeRuntimeVrmRenderedSourceCount"];
  nativeRuntimeVrmRenderMissingCount?: ValidationManifestRun["nativeRuntimeVrmRenderMissingCount"];
  nativeRuntimeVrmRenderFailureCount?: ValidationManifestRun["nativeRuntimeVrmRenderFailureCount"];
  nativeRuntimeVrmRenderAttemptCount?: ValidationManifestRun["nativeRuntimeVrmRenderAttemptCount"];
  nativeRuntimeVrmRenderSuccessCount?: ValidationManifestRun["nativeRuntimeVrmRenderSuccessCount"];
  nativeRuntimeVrmRenderFailureAttemptCount?: ValidationManifestRun["nativeRuntimeVrmRenderFailureAttemptCount"];
  nativeRuntimeVrmRenderCoalescedRequestCount?: ValidationManifestRun["nativeRuntimeVrmRenderCoalescedRequestCount"];
  nativeRuntimeVrmLastRenderDurationMs?: ValidationManifestRun["nativeRuntimeVrmLastRenderDurationMs"];
  nativeRuntimeVrmMaxRenderDurationMs?: ValidationManifestRun["nativeRuntimeVrmMaxRenderDurationMs"];
  nativeRuntimeVrmLastRenderFailureCode?: ValidationManifestRun["nativeRuntimeVrmLastRenderFailureCode"];
  monitorHoldStatus?: ValidationManifestRun["monitorHoldStatus"];
  monitorHoldSampleCount?: ValidationManifestRun["monitorHoldSampleCount"];
  monitorHoldDurationSeconds?: ValidationManifestRun["monitorHoldDurationSeconds"];
  monitorHoldStability?: ValidationManifestRun["monitorHoldStability"];
  monitorHoldAverageBitrateKbps?: ValidationManifestRun["monitorHoldAverageBitrateKbps"];
  monitorHoldMinimumBitrateKbps?: ValidationManifestRun["monitorHoldMinimumBitrateKbps"];
  monitorHoldAverageFps?: ValidationManifestRun["monitorHoldAverageFps"];
  monitorHoldMinimumFps?: ValidationManifestRun["monitorHoldMinimumFps"];
  monitorHoldDroppedFrameIncrease?: ValidationManifestRun["monitorHoldDroppedFrameIncrease"];
  monitorHoldObservedReconnectAttempts?: ValidationManifestRun["monitorHoldObservedReconnectAttempts"];
  faceTrackingStatus?: ValidationManifestRun["faceTrackingStatus"];
  faceTrackingRuntimeFresh?: ValidationManifestRun["faceTrackingRuntimeFresh"];
  faceTrackingRuntimeAgeMs?: ValidationManifestRun["faceTrackingRuntimeAgeMs"];
  faceTrackingFaceLandmarkConfidence?: ValidationManifestRun["faceTrackingFaceLandmarkConfidence"];
  faceTrackingFaceLandmarkReady?: ValidationManifestRun["faceTrackingFaceLandmarkReady"];
  faceTrackingLandmarkMotionScale?: ValidationManifestRun["faceTrackingLandmarkMotionScale"];
  faceTrackingFaceControlScale?: ValidationManifestRun["faceTrackingFaceControlScale"];
  faceTrackingPreparedPngTuberCount?: ValidationManifestRun["faceTrackingPreparedPngTuberCount"];
  faceTrackingVisibleVrmCount?: ValidationManifestRun["faceTrackingVisibleVrmCount"];
  faceTrackingNativeVrmRendererReady?: ValidationManifestRun["faceTrackingNativeVrmRendererReady"];
  faceTrackingActiveMotionCount?: ValidationManifestRun["faceTrackingActiveMotionCount"];
  faceTrackingRigIssueCount?: ValidationManifestRun["faceTrackingRigIssueCount"];
  faceTrackingRigQualityScore?: ValidationManifestRun["faceTrackingRigQualityScore"];
  faceTrackingRigQualityGrade?: ValidationManifestRun["faceTrackingRigQualityGrade"];
  faceTrackingRigPartSeparationScore?: ValidationManifestRun["faceTrackingRigPartSeparationScore"];
  faceTrackingRigDepthContinuityScore?: ValidationManifestRun["faceTrackingRigDepthContinuityScore"];
  faceTrackingRigSemanticSegmentScore?: ValidationManifestRun["faceTrackingRigSemanticSegmentScore"];
  faceTrackingRigEyeMouthSegmentScore?: ValidationManifestRun["faceTrackingRigEyeMouthSegmentScore"];
  faceTrackingRigHorizontalAnchorScore?: ValidationManifestRun["faceTrackingRigHorizontalAnchorScore"];
  faceTrackingRigHighFidelityScore?: ValidationManifestRun["faceTrackingRigHighFidelityScore"];
  faceTrackingRigHighFidelityGrade?: ValidationManifestRun["faceTrackingRigHighFidelityGrade"];
  audioStatus?: ValidationManifestRun["audioStatus"];
  audioMicExpected?: ValidationManifestRun["audioMicExpected"];
  audioMicActivityStatus?: ValidationManifestRun["audioMicActivityStatus"];
  audioMicActivitySource?: ValidationManifestRun["audioMicActivitySource"];
  audioMicActivityObservationCount?: ValidationManifestRun["audioMicActivityObservationCount"];
  audioMicActivityPeakLevel?: ValidationManifestRun["audioMicActivityPeakLevel"];
  audioMicActivityActivePercent?: ValidationManifestRun["audioMicActivityActivePercent"];
  audioMicActivitySessionId?: ValidationManifestRun["audioMicActivitySessionId"];
  audioMicActivityObservedAt?: ValidationManifestRun["audioMicActivityObservedAt"];
  audioMicActivitySessionStartedAt?: ValidationManifestRun["audioMicActivitySessionStartedAt"];
  audioMicActivitySessionEndedAt?: ValidationManifestRun["audioMicActivitySessionEndedAt"];
  audioMicActivityFreshAtEnd?: ValidationManifestRun["audioMicActivityFreshAtEnd"];
  audioOutputRoute?: ValidationManifestRun["audioOutputRoute"];
  audioMonitorHeadphonesOnly?: ValidationManifestRun["audioMonitorHeadphonesOnly"];
  audioNativeMonitorRoute?: ValidationManifestRun["audioNativeMonitorRoute"];
  audioNativeMonitorRouteMatchesOutput?: ValidationManifestRun["audioNativeMonitorRouteMatchesOutput"];
  audioNativeMonitorHeadphonesConnected?: ValidationManifestRun["audioNativeMonitorHeadphonesConnected"];
  audioNativeMonitorWrittenFrames?: ValidationManifestRun["audioNativeMonitorWrittenFrames"];
  audioNativeMonitorDroppedFrames?: ValidationManifestRun["audioNativeMonitorDroppedFrames"];
  audioNativeMonitorWrittenBuffers?: ValidationManifestRun["audioNativeMonitorWrittenBuffers"];
  audioNativeMonitorDroppedBuffers?: ValidationManifestRun["audioNativeMonitorDroppedBuffers"];
  audioNativeMonitorRunning?: ValidationManifestRun["audioNativeMonitorRunning"];
  audioMonitorRecoveryCount?: ValidationManifestRun["audioMonitorRecoveryCount"];
  audioMonitorRecoveryFailureCount?: ValidationManifestRun["audioMonitorRecoveryFailureCount"];
  audioMonitorLastRecoveryReason?: ValidationManifestRun["audioMonitorLastRecoveryReason"];
  audioMonitorSuspended?: ValidationManifestRun["audioMonitorSuspended"];
  audioMonitorLatencyStatus?: ValidationManifestRun["audioMonitorLatencyStatus"];
  audioMonitorLatencyMs?: ValidationManifestRun["audioMonitorLatencyMs"];
  audioMonitorLatencyBudgetMs?: ValidationManifestRun["audioMonitorLatencyBudgetMs"];
  audioMonitorLatencySource?: ValidationManifestRun["audioMonitorLatencySource"];
  audioMonitorTuningNote?: ValidationManifestRun["audioMonitorTuningNote"];
  audioBluetoothRoute?: ValidationManifestRun["audioBluetoothRoute"];
  audioBluetoothTuningReviewed?: ValidationManifestRun["audioBluetoothTuningReviewed"];
  chatReadoutStatus?: ValidationManifestRun["chatReadoutStatus"];
  chatReadoutPlatformChatEnabled?: ValidationManifestRun["chatReadoutPlatformChatEnabled"];
  chatReadoutReaderEnabled?: ValidationManifestRun["chatReadoutReaderEnabled"];
  chatReadoutConnectionPhase?: ValidationManifestRun["chatReadoutConnectionPhase"];
  chatReadoutConnectionLabel?: ValidationManifestRun["chatReadoutConnectionLabel"];
  chatReadoutConnectionMessage?: ValidationManifestRun["chatReadoutConnectionMessage"];
  chatReadoutSpokenMessageCount?: ValidationManifestRun["chatReadoutSpokenMessageCount"];
  chatReadoutSpeechFailureCount?: ValidationManifestRun["chatReadoutSpeechFailureCount"];
  qualityAutomationStatus?: ValidationManifestRun["qualityAutomationStatus"];
  qualityAutomationLiveUpdateCount?: ValidationManifestRun["qualityAutomationLiveUpdateCount"];
  qualityAutomationNextTargetCount?: ValidationManifestRun["qualityAutomationNextTargetCount"];
  qualityAutomationFailureCount?: ValidationManifestRun["qualityAutomationFailureCount"];
  platformPublishingPlatform?: ValidationManifestRun["platformPublishingPlatform"];
  platformPublishingStatus?: ValidationManifestRun["platformPublishingStatus"];
  platformPublishingFreshnessStatus?: ValidationManifestRun["platformPublishingFreshnessStatus"];
  platformPublishingCheckedAt?: ValidationManifestRun["platformPublishingCheckedAt"];
  platformPublishingFreshnessAgeMinutes?: ValidationManifestRun["platformPublishingFreshnessAgeMinutes"];
  platformPublishingObservedAgeMinutes?: ValidationManifestRun["platformPublishingObservedAgeMinutes"];
  platformPublishingYoutubeHasBroadcastId?: ValidationManifestRun["platformPublishingYoutubeHasBroadcastId"];
  platformPublishingYoutubeHasStreamId?: ValidationManifestRun["platformPublishingYoutubeHasStreamId"];
  platformPublishingYoutubeBroadcastStatus?: ValidationManifestRun["platformPublishingYoutubeBroadcastStatus"];
  platformPublishingYoutubeBoundStreamId?: ValidationManifestRun["platformPublishingYoutubeBoundStreamId"];
  platformPublishingYoutubeBroadcastPrivacyStatus?: ValidationManifestRun["platformPublishingYoutubeBroadcastPrivacyStatus"];
  platformPublishingYoutubeStreamStatus?: ValidationManifestRun["platformPublishingYoutubeStreamStatus"];
  platformPublishingYoutubeHealthStatus?: ValidationManifestRun["platformPublishingYoutubeHealthStatus"];
  platformPublishingYoutubeHealthIssueCount?: ValidationManifestRun["platformPublishingYoutubeHealthIssueCount"];
  platformPublishingTwitchLiveStatus?: ValidationManifestRun["platformPublishingTwitchLiveStatus"];
  platformPublishingTwitchStartedAt?: ValidationManifestRun["platformPublishingTwitchStartedAt"];
  platformPublishingTwitchHasCategoryId?: ValidationManifestRun["platformPublishingTwitchHasCategoryId"];
  platformPublishingTwitchChannelTitle?: ValidationManifestRun["platformPublishingTwitchChannelTitle"];
  platformPublishingTwitchChannelCategory?: ValidationManifestRun["platformPublishingTwitchChannelCategory"];
  platformPublishingTwitchChannelCategoryId?: ValidationManifestRun["platformPublishingTwitchChannelCategoryId"];
  platformPublishingTwitchChannelLanguage?: ValidationManifestRun["platformPublishingTwitchChannelLanguage"];
  platformPublishingTwitchViewerCount?: ValidationManifestRun["platformPublishingTwitchViewerCount"];
}): ValidationManifestRun => ({
  id: `validation-${devicePlatform}`,
  fingerprint,
  createdAt,
  ageDays: 0,
  fresh,
  matchesScope,
  eligible,
  devicePlatform,
  androidPublisherMode,
  deviceName: devicePlatform === "ios" ? "iPhone 15 Pro" : "Pixel 8 Pro",
  osVersion: devicePlatform === "ios" ? "iOS 18.5" : "Android 15",
  physicalDevice,
  physicalDeviceStatus,
  appBuild,
  networkProfile,
  sceneFingerprint,
  targetPlatform,
  transport,
  requestedVideoWidth,
  requestedVideoHeight,
  requestedVideoFps,
  result,
  nativeRuntimePlatform: nativeRuntimePlatform ?? devicePlatform,
  nativeRuntimeSessionId,
  nativeRuntimeSessionStartedAt,
  nativeRuntimeSessionEndedAt,
  nativeRuntimeStatus,
  nativeRuntimePublisherState,
  nativeRuntimePublisherPublishGeneration,
  nativeRuntimeCurrentPublishVideoFrames,
  nativeRuntimeCurrentPublishAudioFrames,
  nativeRuntimeNetworkReported,
  nativeRuntimeNetworkStatus,
  nativeRuntimeNetworkTransport,
  nativeRuntimeNetworkConstrained,
  nativeRuntimeNetworkMetered,
  nativeRuntimeNetworkExpensive,
  nativeRuntimeNetworkDownstreamKbps,
  nativeRuntimeNetworkUpstreamKbps,
  nativeRuntimeNetworkChangeCount,
  nativeRuntimeNetworkChangedAt,
  nativeRuntimeNetworkSampledAt,
  nativeRuntimeContinuityStatus,
  nativeRuntimeVideoStallCount,
  nativeRuntimeAudioStallCount,
  nativeRuntimeMaxVideoStallDurationMs,
  nativeRuntimeMaxAudioStallDurationMs,
  nativeRuntimeAvSyncStatus,
  nativeRuntimeAvSyncSkewMs,
  nativeRuntimeAvSyncMaxAbsSkewMs,
  nativeRuntimeAvSyncSampleCount,
  nativeRuntimeAvSyncOutOfSyncSampleCount,
  nativeRuntimeAvSyncIncidentCount,
  nativeRuntimeAvSyncCriticalIncidentCount,
  nativeRuntimeAvSyncMaxConsecutiveOutOfSyncSamples,
  nativeRuntimeVideoEncoderBackend,
  nativeRuntimeAudioEncoderBackend,
  nativeRuntimeEncoderProbeStatus,
  nativeRuntimeEncoderProbeActiveEncoderInstancesVerified,
  nativeRuntimeEncoderProbeVideoEncodedOutputCount,
  nativeRuntimeEncoderProbeAudioEncodedOutputCount,
  nativeRuntimeEncoderProbeVideoBackend,
  nativeRuntimeEncoderProbeAudioBackend,
  nativeRuntimeEncoderProbeVideoConfigured,
  nativeRuntimeEncoderProbeAudioConfigured,
  nativeRuntimeEncoderProbeVideoWidth,
  nativeRuntimeEncoderProbeVideoHeight,
  nativeRuntimeEncoderProbeVideoFps,
  nativeRuntimeEncoderProbeMatchesRequestedOutput,
  nativeRuntimeCongested,
  nativeRuntimeQueuedItems,
  nativeRuntimeCacheSize,
  nativeRuntimeBitrateAdaptationStatus,
  nativeRuntimeControlOwner,
  nativeRuntimeControllerState,
  nativeRuntimeBaselineTargetKbps,
  nativeRuntimeEffectiveTargetKbps,
  nativeRuntimeFloorTargetKbps,
  nativeRuntimePendingTargetKbps,
  nativeRuntimeAutomaticReductionCount,
  nativeRuntimeAutomaticRestorationCount,
  nativeRuntimePressureSampleCount,
  nativeRuntimeHealthySampleCount,
  nativeRuntimeCooldownRemainingMs,
  nativeRuntimeRecoveryEligibleInMs,
  nativeRuntimePublishGeneration,
  nativeRuntimeCumulativeReconnectCount,
  nativeRuntimeLastDecisionAt,
  nativeRuntimeLastDecisionReason,
  nativeRuntimeInitialVideoBitrateKbps,
  nativeRuntimeRequestedVideoBitrateKbps,
  nativeRuntimeAppliedVideoBitrateKbps,
  nativeRuntimeMinimumAppliedVideoBitrateKbps,
  nativeRuntimeLiveVideoBitrateUpdateCount,
  nativeRuntimeLiveVideoBitrateUpdateFailureCount,
  nativeRuntimeLastVideoBitrateUpdateAt,
  nativeRuntimeDroppedVideoFrames,
  nativeRuntimeDroppedAudioFrames,
  nativeRuntimeCompositionStatus,
  nativeRuntimeCompositionAppliedCount,
  nativeRuntimeCompositionAppliedKinds,
  nativeRuntimeCompositionSkippedCount,
  nativeRuntimeCompositionSkippedKinds,
  nativeRuntimeSentVideoFrames,
  nativeRuntimeSentAudioFrames,
  nativeRuntimeBytesWritten,
  nativeRuntimeMicCaptureStatus,
  nativeRuntimeMicCaptureBackend,
  nativeRuntimeMicCaptureSampleRate,
  nativeRuntimeMicCaptureFallbackFrames,
  nativeRuntimeMicCaptureLifecycleEventCount,
  nativeRuntimeMicCaptureRouteChangeCount,
  nativeRuntimeMicCaptureInterruptionCount,
  nativeRuntimeMicCaptureRecoveryCount,
  nativeRuntimeMicCaptureRecoveryFailureCount,
  nativeRuntimeMicCaptureUnrecoveredEventCount,
  nativeRuntimeMicCaptureLastRecoveryReason,
  nativeRuntimeMicCaptureLastRecoveryAt,
  nativeRuntimeMicCaptureSuspended,
  nativeRuntimePlaybackCaptureStatus,
  nativeRuntimePlaybackCaptureBackend,
  nativeRuntimePlaybackCaptureSampleRate,
  nativeRuntimePlaybackCapturedFrames,
  nativeRuntimePlaybackDroppedFrames,
  nativeRuntimePlaybackUnderrunFrames,
  nativeRuntimePlaybackBufferedFrames,
  nativeRuntimePlaybackCaptureLifecycleEventCount,
  nativeRuntimePlaybackCaptureRouteChangeCount,
  nativeRuntimePlaybackCaptureInterruptionCount,
  nativeRuntimePlaybackCaptureRecoveryCount,
  nativeRuntimePlaybackCaptureRecoveryFailureCount,
  nativeRuntimePlaybackCaptureUnrecoveredEventCount,
  nativeRuntimePlaybackCaptureLastRecoveryReason,
  nativeRuntimePlaybackCaptureLastRecoveryAt,
  nativeRuntimePlaybackCaptureSuspended,
  nativeRuntimeVideoFrameIntervalSampleCount,
  nativeRuntimeVideoFrameIntervalAverageMs,
  nativeRuntimeVideoFrameIntervalMaxMs,
  nativeRuntimeVideoFrameIntervalJitterMs,
  nativeRuntimeStillImageAssetCount,
  nativeRuntimeStillImageAssetLoadedCount,
  nativeRuntimeStillImageAssetMissingCount,
  nativeRuntimeStillImageAssetDecodedCount,
  nativeRuntimeStillImageAssetDecodedPixelCount,
  nativeRuntimeStillImageAssetCompositedCount,
  nativeRuntimeStillImageAssetCompositedPixelCount,
  nativeRuntimeCompositorBackend,
  nativeRuntimeCompositedFrameCount,
  nativeRuntimeDroppedFrameCount,
  nativeRuntimeCompositionFailureCount,
  nativeRuntimeLiveRenderGraphReloadCount,
  nativeRuntimeLiveRenderGraphRejectedUpdateCount,
  nativeRuntimeStillImageAssetAppGroupCount,
  nativeRuntimeStillImageAssetAppGroupLoadedCount,
  nativeRuntimeStillImageAssetAppGroupDecodedCount,
  nativeRuntimeStillImageAssetAppGroupDecodedPixelCount,
  nativeRuntimeStillImageAssetAppGroupCompositedCount,
  nativeRuntimeStillImageAssetAppGroupCompositedPixelCount,
  nativeRuntimeLive2dSourceCount,
  nativeRuntimeLive2dPosePayloadCount,
  nativeRuntimeLive2dActivePoseCount,
  nativeRuntimeLive2dMissingPoseCount,
  nativeRuntimeLive2dRuntimeStatuses,
  nativeRuntimeLive2dRendererStatus,
  nativeRuntimeLive2dRendererBackend,
  nativeRuntimeLive2dSdkAvailable,
  nativeRuntimeLive2dSdkCoreVersion,
  nativeRuntimeLive2dSdkFingerprintVerified,
  nativeRuntimeLive2dSdkMode,
  nativeRuntimeLive2dSdkReleaseTrustVerified,
  nativeRuntimeLive2dModelLoadedCount,
  nativeRuntimeLive2dRenderedSourceCount,
  nativeRuntimeLive2dRenderMissingCount,
  nativeRuntimeLive2dRenderFailureCount,
  nativeRuntimeLive2dRenderAttemptCount,
  nativeRuntimeLive2dRenderSuccessCount,
  nativeRuntimeLive2dRenderedPixelCount,
  nativeRuntimeLive2dPoseAppliedSourceCount,
  nativeRuntimeVrmSourceCount,
  nativeRuntimeVrmPosePayloadCount,
  nativeRuntimeVrmActivePoseCount,
  nativeRuntimeVrmMissingPoseCount,
  nativeRuntimeVrmRendererStatus,
  nativeRuntimeVrmRendererBackend,
  nativeRuntimeVrmModelLoadedCount,
  nativeRuntimeVrmModelVersions,
  nativeRuntimeVrmHumanoidBoneCount,
  nativeRuntimeVrmExpressionCount,
  nativeRuntimeVrmMeshPrimitiveCount,
  nativeRuntimeVrmSkinnedMeshPrimitiveCount,
  nativeRuntimeVrmSkinJointCount,
  nativeRuntimeVrmPositionAccessorCount,
  nativeRuntimeVrmVertexCount,
  nativeRuntimeVrmIndexCount,
  nativeRuntimeVrmBoundsAccessorCount,
  nativeRuntimeVrmSkinningAttributePrimitiveCount,
  nativeRuntimeVrmTrianglePrimitiveCount,
  nativeRuntimeVrmUnsupportedPrimitiveModeCount,
  nativeRuntimeVrmNormalAccessorCount,
  nativeRuntimeVrmTexcoordAccessorCount,
  nativeRuntimeVrmMorphTargetCount,
  nativeRuntimeVrmMaterialCount,
  nativeRuntimeVrmTextureCount,
  nativeRuntimeVrmImageCount,
  nativeRuntimeVrmUnsupportedImageMimeCount,
  nativeRuntimeVrmTransparentMaterialCount,
  nativeRuntimeVrmPoseBoneCount,
  nativeRuntimeVrmPoseBoneAppliedCount,
  nativeRuntimeVrmPoseBoneUnsupportedCount,
  nativeRuntimeVrmPoseExpressionCount,
  nativeRuntimeVrmPoseExpressionAppliedCount,
  nativeRuntimeVrmPoseExpressionUnsupportedCount,
  nativeRuntimeVrmRenderedSourceCount,
  nativeRuntimeVrmRenderMissingCount,
  nativeRuntimeVrmRenderFailureCount,
  nativeRuntimeVrmRenderAttemptCount,
  nativeRuntimeVrmRenderSuccessCount,
  nativeRuntimeVrmRenderFailureAttemptCount,
  nativeRuntimeVrmRenderCoalescedRequestCount,
  nativeRuntimeVrmLastRenderDurationMs,
  nativeRuntimeVrmMaxRenderDurationMs,
  nativeRuntimeVrmLastRenderFailureCode,
  monitorHoldStatus,
  monitorHoldSampleCount,
  monitorHoldDurationSeconds,
  monitorHoldStability,
  monitorHoldAverageBitrateKbps,
  monitorHoldMinimumBitrateKbps,
  monitorHoldAverageFps,
  monitorHoldMinimumFps,
  monitorHoldDroppedFrameIncrease,
  monitorHoldObservedReconnectAttempts,
  faceTrackingStatus,
  faceTrackingRuntimeFresh,
  faceTrackingRuntimeAgeMs,
  faceTrackingFaceLandmarkConfidence,
  faceTrackingFaceLandmarkReady,
  faceTrackingLandmarkMotionScale,
  faceTrackingFaceControlScale,
  faceTrackingPreparedPngTuberCount,
  faceTrackingVisibleVrmCount,
  faceTrackingNativeVrmRendererReady,
  faceTrackingActiveMotionCount,
  faceTrackingRigIssueCount,
  faceTrackingRigQualityScore,
  faceTrackingRigQualityGrade,
  faceTrackingRigPartSeparationScore,
  faceTrackingRigDepthContinuityScore,
  faceTrackingRigSemanticSegmentScore,
  faceTrackingRigEyeMouthSegmentScore,
  faceTrackingRigHorizontalAnchorScore,
  faceTrackingRigHighFidelityScore,
  faceTrackingRigHighFidelityGrade,
  audioStatus,
  audioMicExpected,
  audioMicActivityStatus,
  audioMicActivitySource,
  audioMicActivityObservationCount,
  audioMicActivityPeakLevel,
  audioMicActivityActivePercent,
  audioMicActivitySessionId,
  audioMicActivityObservedAt,
  audioMicActivitySessionStartedAt,
  audioMicActivitySessionEndedAt,
  audioMicActivityFreshAtEnd,
  audioOutputRoute,
  audioMonitorHeadphonesOnly,
  audioNativeMonitorRoute,
  audioNativeMonitorRouteMatchesOutput,
  audioNativeMonitorHeadphonesConnected,
  audioNativeMonitorWrittenFrames,
  audioNativeMonitorDroppedFrames,
  audioNativeMonitorWrittenBuffers,
  audioNativeMonitorDroppedBuffers,
  audioNativeMonitorRunning,
  audioMonitorRecoveryCount,
  audioMonitorRecoveryFailureCount,
  audioMonitorLastRecoveryReason,
  audioMonitorSuspended,
  audioMonitorLatencyStatus,
  audioMonitorLatencyMs,
  audioMonitorLatencyBudgetMs,
  audioMonitorLatencySource,
  audioMonitorTuningNote,
  audioBluetoothRoute,
  audioBluetoothTuningReviewed,
  chatReadoutStatus,
  chatReadoutPlatformChatEnabled,
  chatReadoutReaderEnabled,
  chatReadoutConnectionPhase,
  chatReadoutConnectionLabel,
  chatReadoutConnectionMessage,
  chatReadoutSpokenMessageCount,
  chatReadoutSpeechFailureCount,
  qualityAutomationStatus,
  qualityAutomationLiveUpdateCount,
  qualityAutomationNextTargetCount,
  qualityAutomationFailureCount,
  platformPublishingPlatform,
  platformPublishingStatus,
  platformPublishingFreshnessStatus,
  platformPublishingCheckedAt,
  platformPublishingFreshnessAgeMinutes,
  platformPublishingObservedAgeMinutes,
  platformPublishingYoutubeHasBroadcastId,
  platformPublishingYoutubeHasStreamId,
  platformPublishingYoutubeBroadcastStatus,
  platformPublishingYoutubeBoundStreamId,
  platformPublishingYoutubeBroadcastPrivacyStatus,
  platformPublishingYoutubeStreamStatus,
  platformPublishingYoutubeHealthStatus,
  platformPublishingYoutubeHealthIssueCount,
  platformPublishingTwitchLiveStatus,
  platformPublishingTwitchStartedAt,
  platformPublishingTwitchHasCategoryId,
  platformPublishingTwitchChannelTitle,
  platformPublishingTwitchChannelCategory,
  platformPublishingTwitchChannelCategoryId,
  platformPublishingTwitchChannelLanguage,
  platformPublishingTwitchViewerCount,
  summary: "Validation run retained.",
  recommendation: "Keep this run with release evidence."
});
