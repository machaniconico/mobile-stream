import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  gitleaksHistoryBaselinePath,
  gitleaksHistoryScanArtifactPath,
  releaseConfigArtifactPaths,
  sourceSecretScanArtifactGroup,
  sourceSecretScanArtifactPath,
  requiredReleaseGateLabels
} from "./release-artifact-policy.mjs";
import { distributionArtifactManifestPath } from "./verify-distribution-artifacts.mjs";
import { dashboardEvidenceManifestPath } from "./verify-platform-dashboard-evidence.mjs";
import { storeReleaseReportArtifactGroup, storeReleaseReportType } from "./release-store-build.mjs";
import { storeSubmissionChecklistPath } from "./verify-store-submission-checklist.mjs";
import {
  createPhysicalDevicePreflightReport,
  physicalDevicePreflightArtifactGroup,
  writePhysicalDevicePreflightReport
} from "./verify-physical-devices.mjs";
import { validateStoreSubmissionApproval } from "./verify-store-submission-approval.mjs";
import { createRgbaPngFixture } from "./png-test-fixtures.mjs";
import { acquireReleaseTestLock, releaseTestLockHookTimeoutMs } from "./release-test-lock.mjs";
import { requiredBrowserUiTextChecks } from "./browser-ui-required-text.mjs";
import {
  nativeBuildArtifactRecords,
  nativeBuildFixturePaths,
  writeNativeBuildFixture
} from "./native-build-test-fixtures.mjs";

const fixtureRoot = ".artifacts/store-approval-test";
const nativeBuildPaths = nativeBuildFixturePaths(fixtureRoot);
const generatedFiles = [
  "dist/index.html",
  "dist/assets/store-approval-test.js",
  "dist/assets/store-approval-test.css",
  ".artifacts/rn/main.ios.jsbundle",
  ".artifacts/rn/index.android.bundle",
  gitleaksHistoryScanArtifactPath,
  sourceSecretScanArtifactPath,
  ".artifacts/mobile-live-caster-desktop.png",
  ".artifacts/mobile-live-caster-mobile.png",
  ".artifacts/distribution-artifacts.json",
  ".artifacts/store-approval-test/app-release.aab",
  ".artifacts/store-approval-test/MobileLiveCaster.ipa",
  ".artifacts/platform-dashboard-evidence.json",
  ".artifacts/store-approval-test/youtube-dashboard.png",
  ".artifacts/store-approval-test/twitch-dashboard.png",
  ".artifacts/store-approval-test/youtube-dashboard.json",
  ".artifacts/store-approval-test/twitch-dashboard.json",
  ".artifacts/store-approval-test/store-release-report.json",
  ".artifacts/store-submission-checklist.json",
  ".artifacts/store-approval-test/submission-metadata.json",
  ".artifacts/store-approval-test/submission-review.md",
  ".artifacts/store-approval-test/ios-store.png",
  ".artifacts/store-approval-test/android-store.png",
  ".artifacts/store-approval-test/physical-device-preflight.json",
  ".artifacts/store-approval-test/support-bundle.json",
  ".artifacts/store-approval-test/ui-evidence.json",
  ".artifacts/store-approval-test/release-report.json",
  ...nativeBuildPaths.allPaths
];
const fileBackups = new Map();
let releaseTestUnlock = () => {};
const tinyPngBytes = createRgbaPngFixture(1, 1);
const pngBytes = pngWithDimensions(1179, 2556);
const dashboardPngBytes = pngWithDimensions(1440, 900);
const minimumDistributionArtifactBytes = 1_048_576;
const capturedAt = new Date().toISOString();
const appBuild = "rc-1";
const storeReleaseReportPath = ".artifacts/store-approval-test/store-release-report.json";
const approvalReportPath = ".artifacts/store-approval-test/release-report.json";
const physicalDevicePreflightPath = ".artifacts/store-approval-test/physical-device-preflight.json";
const emptySceneFingerprint = "scene2-h11111111-n1-scene-topology1-h741638a5-n2";
const visibleLive2DSceneFingerprint = "scene2-h22222222-n1-scene-topology1-h58822087-n18";

vi.setConfig({ hookTimeout: releaseTestLockHookTimeoutMs });

describe("store submission approval verifier", () => {
  beforeAll(() => {
    releaseTestUnlock = acquireReleaseTestLock();
    snapshotFiles(generatedFiles);
    writeFixtureFiles();
  });

  afterAll(() => {
    try {
      restoreFiles();
    } finally {
      releaseTestUnlock();
      releaseTestUnlock = () => {};
    }
  });

  it("accepts a passed RC report with final real-device store-submission evidence captured", () => {
    const failures = validateStoreSubmissionApproval(createReport(), readStoreManifest(), approvalOptions());

    expect(failures).toEqual([]);
  });

  it("accepts store submission approval with one visible Live2D source backed by iOS and Android release proof", () => {
    const failures = validateStoreSubmissionApproval(
      createReport({ includeVisibleLive2D: true }),
      readStoreManifest(),
      approvalOptions()
    );

    expect(failures).toEqual([]);
  });

  it("rejects symlinked release report inputs before reading linked reports", () => {
    const outsideReport = ".artifacts/store-approval-test/outside-release-report.json";
    const reportLink = ".artifacts/store-approval-test/release-report-link.json";
    writeFile(outsideReport, JSON.stringify({ secret: "Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456" }));
    symlinkSync(resolve(outsideReport), reportLink);

    try {
      const result = runApproval([reportLink]);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`release-candidate report must not be a symbolic link: ${reportLink}`);
      expect(result.stderr).not.toContain("Authorization");
    } finally {
      rmSync(reportLink, { force: true });
      rmSync(outsideReport, { force: true });
    }
  });

  it("rejects symlinked support bundles before reading linked bundle evidence", () => {
    writeReport(approvalReportPath, createReport());
    const supportBundlePath = ".artifacts/store-approval-test/support-bundle.json";
    const outsideSupportBundle = ".artifacts/store-approval-test/outside-support-bundle.json";
    writeFile(outsideSupportBundle, readFileSync(supportBundlePath));
    rmSync(supportBundlePath, { force: true });
    symlinkSync(resolve(outsideSupportBundle), supportBundlePath);

    try {
      const result = runApproval([approvalReportPath, "--allow-dirty"]);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`Support bundle must not be a symbolic link: ${resolve(supportBundlePath)}`);
    } finally {
      rmSync(supportBundlePath, { force: true });
      rmSync(outsideSupportBundle, { force: true });
      writeSupportBundleFixture();
    }
  });

  it("rejects development-only RC reports for final store submission approval", () => {
    const report = createReport();
    report.git.dirty = true;
    report.git.statusShort = " M scripts/verify-store-submission-approval.test.mjs";
    report.options.allowDirty = true;
    report.options.allowCommitMismatch = true;
    const cleanGitGate = report.gates.find((gate) => gate.label === "Verify clean git worktree");
    cleanGitGate.status = "skipped";
    cleanGitGate.exitCode = null;
    cleanGitGate.error = "Allowed by --allow-dirty.";

    const failures = validateStoreSubmissionApproval(report, readStoreManifest(), approvalOptions());

    expect(failures).toContain(
      "Release report was generated from a dirty worktree and cannot be used for store submission approval."
    );
    expect(failures).toContain("Release report was generated with --allow-dirty and cannot be used for store submission approval.");
    expect(failures).toContain(
      "Release report was generated with --allow-commit-mismatch and cannot be used for store submission approval."
    );
    expect(failures).toContain("Release report clean git worktree gate must be passed for store submission approval.");
  });

  it("rejects warning-approved RC reports for final store submission approval", () => {
    const report = createReport();
    report.options.allowWarnings = true;

    const failures = validateStoreSubmissionApproval(report, readStoreManifest(), approvalOptions());

    expect(failures).toContain("Report was generated with --allow-warnings and cannot be used for commercial approval.");
    expect(failures).toContain("Release report was generated with --allow-warnings and cannot be used for store submission approval.");
  });

  it("rejects RC reports missing clean-git approval evidence", () => {
    const report = createReport();
    report.gates = report.gates.filter((gate) => gate.label !== "Verify clean git worktree");

    const failures = validateStoreSubmissionApproval(report, readStoreManifest(), approvalOptions());

    expect(failures).toContain("Release report clean git worktree gate is missing from store submission approval evidence.");
  });

  it("rejects approval when the RC report did not capture a referenced store artifact", () => {
    const report = createReport();
    report.artifacts.files = report.artifacts.files.filter(
      (artifact) => artifact.path !== ".artifacts/store-approval-test/submission-review.md"
    );

    const failures = validateStoreSubmissionApproval(report, readStoreManifest(), approvalOptions());

    expect(failures).toContain("Release report is missing store submission artifact .artifacts/store-approval-test/submission-review.md.");
  });

  it("rejects approval when distribution artifact evidence is missing from the RC report", () => {
    const report = createReport();
    report.artifacts.files = report.artifacts.files.filter((artifact) => artifact.path !== distributionArtifactManifestPath);

    const failures = validateStoreSubmissionApproval(report, readStoreManifest(), approvalOptions());

    expect(failures).toContain(
      "Store submission approval requires distribution manifest .artifacts/distribution-artifacts.json in the RC report."
    );
  });

  it("rejects approval when the physical-device gate hash is detached from its artifact", () => {
    const report = createReport();
    const gate = report.gates.find((entry) => entry.label === "Verify physical device preflight");
    gate.evidence.sha256 = "0".repeat(64);

    const failures = validateStoreSubmissionApproval(report, readStoreManifest(), approvalOptions());

    expect(failures).toContain(
      "Physical-device preflight gate evidence SHA-256 does not match the preflight artifact record."
    );
  });

  it("rejects approval when a referenced distribution payload is missing from the RC report", () => {
    const report = createReport();
    report.artifacts.files = report.artifacts.files.filter(
      (artifact) => artifact.path !== ".artifacts/store-approval-test/app-release.aab"
    );

    const failures = validateStoreSubmissionApproval(report, readStoreManifest(), approvalOptions());

    expect(failures).toContain("Release report is missing distribution artifact .artifacts/store-approval-test/app-release.aab.");
  });

  it("rejects approval when dashboard status JSON evidence is missing from the RC report", () => {
    const report = createReport();
    report.artifacts.files = report.artifacts.files.filter(
      (artifact) => artifact.path !== ".artifacts/store-approval-test/twitch-dashboard.json"
    );

    const failures = validateStoreSubmissionApproval(report, readStoreManifest(), approvalOptions());

    expect(failures).toContain("Release report is missing dashboard evidence artifact .artifacts/store-approval-test/twitch-dashboard.json.");
  });

  it("rejects approval when dashboard status JSON evidence is stale", () => {
    writeDashboardEvidenceFixture({ checkedAt: new Date(Date.now() - 48 * 3_600_000).toISOString() });

    const failures = validateStoreSubmissionApproval(createReport(), readStoreManifest(), approvalOptions());

    expect(failures).toContain(
      "Dashboard evidence status JSON .artifacts/store-approval-test/youtube-dashboard.json is 48h old, above the 24h store-submission approval gate."
    );
    expect(failures).toContain(
      "Dashboard evidence status JSON .artifacts/store-approval-test/twitch-dashboard.json is 48h old, above the 24h store-submission approval gate."
    );

    writeDashboardEvidenceFixture();
  });

  it("rejects approval when store-release orchestration evidence is missing from the RC report", () => {
    const report = createReport();
    report.artifacts.files = report.artifacts.files.filter((artifact) => artifact.group !== storeReleaseReportArtifactGroup);

    const failures = validateStoreSubmissionApproval(report, readStoreManifest(), approvalOptions());

    expect(failures).toContain("Store submission approval requires store-release orchestration report in the RC report.");
  });

  it("rejects approval when the store-release report was generated from a dirty worktree", () => {
    const storeReleaseReport = JSON.parse(readFileSync(storeReleaseReportPath, "utf8"));
    storeReleaseReport.git.dirty = true;
    storeReleaseReport.git.statusShort = " M scripts/verify-store-submission-approval.test.mjs";
    storeReleaseReport.options.allowDirty = true;
    writeFile(storeReleaseReportPath, JSON.stringify(storeReleaseReport, null, 2));

    const failures = validateStoreSubmissionApproval(createReport(), readStoreManifest(), approvalOptions());

    expect(failures).toContain("Store release report was generated from a dirty worktree.");
    expect(failures).toContain("Store release report was generated with --allow-dirty.");

    writeStoreReleaseFixture();
  });

  it("rejects approval when the store-release gate evidence does not match the artifact", () => {
    const report = createReport();
    const gate = report.gates.find((entry) => entry.label === "Verify store release orchestration report");
    gate.evidence.sha256 = "0".repeat(64);

    const failures = validateStoreSubmissionApproval(report, readStoreManifest(), approvalOptions());

    expect(failures).toContain("Store release orchestration gate evidence SHA-256 does not match the RC report store-release artifact.");
  });

  it("rejects UI-evidence draft screenshots for final store submission approval", () => {
    writeStoreSubmissionFixture({ screenshotSource: "uiEvidenceDraft" });
    const failures = validateStoreSubmissionApproval(createReport(), readStoreManifest(), approvalOptions());

    expect(failures).toContain(
      "Store submission screenshot .artifacts/store-approval-test/ios-store.png must be captured from a real device for final store submission."
    );
    expect(failures).toContain(
      "Store submission screenshot .artifacts/store-approval-test/android-store.png must be captured from a real device for final store submission."
    );

    writeStoreSubmissionFixture();
  });

  it("rejects approval when store screenshots were captured from a different app build", () => {
    writeStoreSubmissionFixture({ appBuild: "rc-2" });

    const failures = validateStoreSubmissionApproval(createReport(), readStoreManifest(), approvalOptions());

    expect(failures).toContain(
      "Store submission screenshot .artifacts/store-approval-test/ios-store.png app build rc-2 does not match validation evidence build rc-1."
    );
    expect(failures).toContain(
      "Store submission screenshot .artifacts/store-approval-test/android-store.png app build rc-2 does not match validation evidence build rc-1."
    );

    writeStoreSubmissionFixture();
  });

  it("rejects approval when store screenshots are stale against the release report", () => {
    writeStoreSubmissionFixture({ capturedAt: new Date(Date.now() - 48 * 3_600_000).toISOString() });

    const failures = validateStoreSubmissionApproval(createReport(), readStoreManifest(), approvalOptions());

    expect(failures).toContain(
      "Store submission screenshot .artifacts/store-approval-test/ios-store.png is 48h older than the release report, above the 24h store-submission approval gate."
    );
    expect(failures).toContain(
      "Store submission screenshot .artifacts/store-approval-test/android-store.png is 48h older than the release report, above the 24h store-submission approval gate."
    );

    writeStoreSubmissionFixture();
  });
});

function approvalOptions() {
  return {
    manifestPath: storeSubmissionChecklistPath,
    maxAgeHours: 24,
    allowDirty: true,
    allowCommitMismatch: false
  };
}

function createReport({ includeVisibleLive2D = false } = {}) {
  const nowMs = Date.now();
  const reportStartedAt = new Date(nowMs - 1_000).toISOString();
  const scanGeneratedAt = new Date(nowMs - 500).toISOString();
  const reportFinishedAt = new Date(nowMs).toISOString();
  writeSupportBundleFixture({ generatedAt: reportStartedAt, includeVisibleLive2D });
  writeUiEvidenceFile();
  writeGitleaksHistoryScanFixture({ generatedAt: scanGeneratedAt });
  writeSourceSecretScanFixture({ generatedAt: scanGeneratedAt });
  const supportBundlePath = ".artifacts/store-approval-test/support-bundle.json";
  return {
    reportVersion: 1,
    app: "MobileLiveCaster",
    type: "release-candidate-verification",
    status: "passed",
    startedAt: reportStartedAt,
    finishedAt: reportFinishedAt,
    durationMs: Date.parse(reportFinishedAt) - Date.parse(reportStartedAt),
    git: {
      commit: currentCommit(),
      branch: "main",
      dirty: false,
      statusShort: ""
    },
    options: {
      skipUi: true,
      physicalDevicePreflightJson: physicalDevicePreflightPath
    },
    supportBundle: {
      path: supportBundlePath,
      absolutePath: resolve(supportBundlePath),
      basename: "support-bundle.json",
      sha256: fileSha256(supportBundlePath)
    },
    artifacts: {
      generatedAt: new Date().toISOString(),
      files: [
        ...releaseConfigArtifactPaths.map((path) => artifactRecord("release-config", path)),
        artifactRecord("web", "dist/index.html"),
        artifactRecord("web", "dist/assets/store-approval-test.js"),
        artifactRecord("web", "dist/assets/store-approval-test.css"),
        artifactRecord("react-native", ".artifacts/rn/main.ios.jsbundle"),
        artifactRecord("react-native", ".artifacts/rn/index.android.bundle"),
        artifactRecord(sourceSecretScanArtifactGroup, gitleaksHistoryScanArtifactPath),
        artifactRecord(sourceSecretScanArtifactGroup, sourceSecretScanArtifactPath),
        ...nativeBuildArtifactRecords(fixtureRoot, artifactRecord),
        artifactRecord("ui", ".artifacts/mobile-live-caster-desktop.png"),
        artifactRecord("ui", ".artifacts/mobile-live-caster-mobile.png"),
        ...distributionArtifactRecords(),
        artifactRecord(storeReleaseReportArtifactGroup, storeReleaseReportPath),
        ...dashboardEvidenceRecords(),
        artifactRecord("store-submission", storeSubmissionChecklistPath),
        artifactRecord("store-submission", ".artifacts/store-approval-test/submission-metadata.json"),
        artifactRecord("store-submission", ".artifacts/store-approval-test/submission-review.md"),
        artifactRecord("store-submission", ".artifacts/store-approval-test/ios-store.png"),
        artifactRecord("store-submission", ".artifacts/store-approval-test/android-store.png"),
        artifactRecord(physicalDevicePreflightArtifactGroup, physicalDevicePreflightPath)
      ]
    },
    gates: [
      ...requiredReleaseGateLabels.map((label) => ({
        label,
        command: "fixture",
        status: "passed",
        startedAt: new Date(Date.now() - 1_000).toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 1,
        exitCode: 0,
        error: null
      })),
      {
        label: "Verify browser UI evidence",
        command: "read .artifacts/store-approval-test/ui-evidence.json",
        status: "passed",
        startedAt: new Date(Date.now() - 1_000).toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 1,
        exitCode: 0,
        error: null,
        evidence: {
          path: ".artifacts/store-approval-test/ui-evidence.json",
          sha256: fileSha256(".artifacts/store-approval-test/ui-evidence.json"),
          target: "http://127.0.0.1:5173/",
          finishedAt: new Date().toISOString(),
          viewports: []
        }
      },
      {
        label: "Verify store release orchestration report",
        command: `read ${storeReleaseReportPath}`,
        status: "passed",
        startedAt: new Date(Date.now() - 1_000).toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 1,
        exitCode: 0,
        error: null,
        evidence: {
          path: storeReleaseReportPath,
          sha256: fileSha256(storeReleaseReportPath),
          status: "passed",
          mode: "execute",
          platforms: ["android", "ios"],
          distributionManifest: distributionManifestSummary(distributionArtifactManifestPath)
        }
      },
      physicalDevicePreflightGateRecord()
    ],
    error: null
  };
}

function writeFixtureFiles() {
  writeFile("dist/index.html", "<!doctype html><title>MobileLiveCaster</title>");
  writeFile("dist/assets/store-approval-test.js", "console.log('store-approval-test');");
  writeFile("dist/assets/store-approval-test.css", "body { color: #111; }");
  writeFile(".artifacts/rn/main.ios.jsbundle", "ios bundle");
  writeFile(".artifacts/rn/index.android.bundle", "android bundle");
  writeGitleaksHistoryScanFixture();
  writeSourceSecretScanFixture();
  writeNativeBuildFixture(fixtureRoot);
  writeFile(".artifacts/mobile-live-caster-desktop.png", pngBytes);
  writeFile(".artifacts/mobile-live-caster-mobile.png", pngBytes);
  writeDistributionFixture();
  writeStoreReleaseFixture();
  writeDashboardEvidenceFixture();
  writeSupportBundleFixture();
  writeStoreSubmissionFixture();
  writePhysicalDevicePreflightFixture();
  writeUiEvidenceFile();
}

function writeGitleaksHistoryScanFixture(patch = {}) {
  writeFile(
    gitleaksHistoryScanArtifactPath,
    JSON.stringify(
      {
        reportVersion: 1,
        app: "MobileLiveCaster",
        type: "gitleaks-history-scan",
        status: "passed",
        generatedAt: new Date().toISOString(),
        gitleaksVersion: "8.30.1",
        git: {
          commit: currentCommit(),
          dirty: false,
          statusShort: "",
          shallowRepository: false
        },
        scannedCommits: 484,
        baselinePath: ".gitleaks-baseline.json",
        baselineSha256: fileSha256(gitleaksHistoryBaselinePath),
        baselineFingerprintCount: 4,
        baselineFingerprints: [
          "07acf4a10f14ed7491a9f97c71cb41a74c5a7c84:src/domain/readiness.test.ts:generic-api-key:19",
          "07acf4a10f14ed7491a9f97c71cb41a74c5a7c84:src/domain/readiness.test.ts:generic-api-key:50",
          "801c776904f1bcec9863e59924537f45d0bbc0e1:src/domain/readiness.test.ts:generic-api-key:21",
          "801c776904f1bcec9863e59924537f45d0bbc0e1:src/domain/readiness.test.ts:generic-api-key:38"
        ],
        rawReportPath: ".artifacts/gitleaks-history-raw.json",
        findingCount: 0,
        findings: [],
        ...patch
      },
      null,
      2
    )
  );
}

function writeSourceSecretScanFixture(patch = {}) {
  writeFile(
    sourceSecretScanArtifactPath,
    JSON.stringify(
      {
        reportVersion: 1,
        app: "MobileLiveCaster",
        type: "source-secret-scan",
        status: "passed",
        generatedAt: new Date().toISOString(),
        git: {
          commit: currentCommit(),
          dirty: false,
          statusShort: ""
        },
        scannedFiles: ["src/mobile/MobileApp.tsx"],
        scannedBytes: 1234,
        findingCount: 0,
        findings: [],
        ...patch
      },
      null,
      2
    )
  );
}

function writeSupportBundleFixture({
  generatedAt = new Date().toISOString(),
  includeVisibleLive2D = false
} = {}) {
  const supportBundlePath = ".artifacts/store-approval-test/support-bundle.json";
  writeFile(
    supportBundlePath,
    JSON.stringify(
      {
        app: { name: "MobileLiveCaster", reportVersion: 1, bundleVersion: 64 },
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
          platformPublishing: {
            privacyStatus: "public",
            youtubeBroadcastBoundStreamId: "stream-1"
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
          publicLaunchLastConfirmationAt: generatedAt,
          publicLaunchLastConfirmationMessage:
            "YouTube Public launch confirmation was accepted by the operator, and the confirmed stream start succeeded. Target: YouTube Live, app privacy public, dashboard privacy public, broadcast selected, stream selected, broadcast status testing. Checklist: 9 pass / 0 warn / 0 fail, Public launch checklist is ready.",
          sceneFingerprint: emptySceneFingerprint,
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
          validationEvidenceConsistentAppBuild: appBuild,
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
          platformPublishingFreshnessCheckedAt: generatedAt,
          platformPublishingFreshnessAgeMinutes: 0,
          platformPublishingFreshnessSummary: "YouTube dashboard status was checked 0 minutes ago.",
          platformPublishingFreshnessRecommendation: "Keep this fresh dashboard snapshot with the release-candidate validation run.",
          validationEvidenceRunManifest: [
            supportBundleManifestRun("ios", "svr1-ios", generatedAt),
            supportBundleManifestRun("android", "svr1-android", generatedAt)
          ]
        }
      },
      null,
      2
    )
  );
  if (includeVisibleLive2D) {
    const supportBundle = JSON.parse(readFileSync(supportBundlePath, "utf8"));
    addVisibleLive2DReleaseProof(supportBundle);
    writeFile(supportBundlePath, JSON.stringify(supportBundle, null, 2));
  }
}

function readyEvidencePersistence() {
  return {
    status: "ready",
    pendingCount: 0,
    validationRuns: { status: "ready", pendingCount: 0, message: "" },
    sessionSummaries: { status: "ready", pendingCount: 0, message: "" },
    summary: "Validation runs and session summaries are durably retained in encrypted storage.",
    action: "No evidence persistence action is required."
  };
}

function addVisibleLive2DReleaseProof(bundle) {
  bundle.scene = visibleLive2DScene();
  bundle.summary.sceneFingerprint = visibleLive2DSceneFingerprint;
  bundle.summary.sourceCount = 1;
  bundle.summary.visibleSourceCount = 1;
  bundle.summary.validationEvidenceRunManifest = bundle.summary.validationEvidenceRunManifest.map((run) => ({
    ...run,
    sceneFingerprint: visibleLive2DSceneFingerprint,
    ...live2DManifestProof(run.devicePlatform)
  }));
}

function visibleLive2DScene() {
  return {
    fingerprint: visibleLive2DSceneFingerprint,
    sourceTopologyFingerprint: "scene-topology1-h58822087-n18",
    sourceCounts: { screen: 0, pngtuber: 0, live2d: 1, vrm: 0, image: 0, solid: 0, text: 0, chat: 0 },
    visibleSourceCount: 1,
    lockedSourceCount: 0,
    live2dSourceCount: 1,
    sources: [{ id: "live2d-visible", kind: "live2d", visible: true, locked: false }]
  };
}

function live2DManifestProof(devicePlatform) {
  return {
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
  };
}

function writePhysicalDevicePreflightFixture(patch = {}) {
  const report = createPhysicalDevicePreflightReport(createPhysicalDevicePreflightFixtureInput());
  writePhysicalDevicePreflightReport(
    {
      ...report,
      git: {
        commit: currentCommit(),
        branch: "main",
        dirty: false,
        statusShort: ""
      },
      ...patch
    },
    physicalDevicePreflightPath
  );
}

function createPhysicalDevicePreflightFixtureInput() {
  return {
    androidAdbOutput: `List of devices attached
R58M123456B device product:r0q model:SM_S901B device:r0q transport_id:4
`,
    androidCommand: { ok: true, tool: "adb", stdout: "", detail: "command succeeded" },
    androidRuntimeProperties: {
      R58M123456B: `[ro.kernel.qemu]: [0]
[ro.boot.qemu]: [0]
[ro.hardware]: [qcom]
`
    },
    androidRuntimeCommands: {
      R58M123456B: { ok: true, tool: "adb", stdout: "", detail: "command succeeded" }
    },
    iosXctraceOutput: `== Devices ==
Release iPhone (17.5.1) (00008110-001234560E91801E)
== Simulators ==
iPhone 16 Pro (18.0) (B50D8051-8C22-4E18-A95B-C3AFB39F9451)
`,
    iosCommand: { ok: true, tool: "xcrun", stdout: "", detail: "command succeeded" },
    toolEvidence: {
      android: {
        deviceList: {
          invocation: "adb devices -l",
          tool: "adb",
          ok: true,
          detail: "command succeeded"
        },
        version: {
          invocation: "adb version",
          tool: "adb",
          ok: true,
          detail: "command succeeded",
          version: "Android Debug Bridge version 1.0.41 / Version 35.0.2 (r12147458)"
        }
      },
      ios: {
        deviceList: {
          invocation: "xcrun xctrace list devices",
          tool: "xcrun",
          ok: true,
          detail: "command succeeded"
        },
        version: {
          invocation: "xcrun xctrace version",
          tool: "xcrun",
          ok: true,
          detail: "command succeeded",
          version: "xctrace version 16.4 (16F6)"
        }
      }
    }
  };
}

function supportBundleManifestRun(devicePlatform, fingerprint, capturedAt = new Date().toISOString()) {
  return {
    id: `validation-${devicePlatform}`,
    fingerprint,
    createdAt: capturedAt,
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
    appBuild,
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
    nativeRuntimeSessionStartedAt: new Date(Date.parse(capturedAt) - 5 * 60 * 1_000).toISOString(),
    nativeRuntimeSessionEndedAt: capturedAt,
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
    nativeRuntimeAvSyncStatus: "in-sync",
    nativeRuntimeAvSyncSkewMs: 8,
    nativeRuntimeAvSyncMaxAbsSkewMs: 34,
    nativeRuntimeAvSyncSampleCount: 3_600,
    nativeRuntimeAvSyncOutOfSyncSampleCount: 0,
    nativeRuntimeAvSyncIncidentCount: 0,
    nativeRuntimeAvSyncCriticalIncidentCount: 0,
    nativeRuntimeAvSyncMaxConsecutiveOutOfSyncSamples: 0,
    nativeRuntimeLive2dSourceCount: 0,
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
    audioMicActivityObservedAt: capturedAt,
    audioMicActivitySessionStartedAt: new Date(Date.parse(capturedAt) - 5 * 60 * 1_000).toISOString(),
    audioMicActivitySessionEndedAt: capturedAt,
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
    nativeRuntimeLastDecisionAt: capturedAt,
    nativeRuntimeInitialVideoBitrateKbps: 3_500,
    nativeRuntimeRequestedVideoBitrateKbps: 2_500,
    nativeRuntimeAppliedVideoBitrateKbps: 2_500,
    nativeRuntimeMinimumAppliedVideoBitrateKbps: 2_500,
    nativeRuntimeLiveVideoBitrateUpdateCount: 1,
    nativeRuntimeLiveVideoBitrateUpdateFailureCount: 0,
    nativeRuntimeLastVideoBitrateUpdateAt: capturedAt,
    platformPublishingPlatform: "youtube-live",
    platformPublishingStatus: "pass",
    platformPublishingFreshnessStatus: "fresh",
    platformPublishingCheckedAt: capturedAt,
    platformPublishingFreshnessAgeMinutes: 0,
    platformPublishingObservedAgeMinutes: 0,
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
    platformPublishingTwitchViewerCount: 0,
    summary: "Validation run retained.",
    recommendation: "Keep this run with release evidence."
  };
}

function writeStoreSubmissionFixture({
  screenshotSource = "realDevice",
  appBuild: screenshotAppBuild = appBuild,
  capturedAt: screenshotCapturedAt = capturedAt
} = {}) {
  writeFile(".artifacts/store-approval-test/ios-store.png", pngBytes);
  writeFile(".artifacts/store-approval-test/android-store.png", pngBytes);
  writeFile(".artifacts/store-approval-test/submission-review.md", "# Store Submission Review\n\n- [ ] Listing reviewed.\n");
  writeFile(
    ".artifacts/store-approval-test/submission-metadata.json",
    JSON.stringify(
      {
        app: "MobileLiveCaster",
        appStore: {
          name: "MobileLiveCaster",
          subtitle: "VTuber Live Studio",
          description:
            "MobileLiveCaster lets creators compose a mobile VTuber scene, prepare RTMPS output, monitor audio, and validate stream readiness before going live.",
          keywords: "VTuber,live,streaming,RTMP,avatar",
          supportUrl: "https://example.com/mobilelivecaster/support",
          privacyPolicyUrl: "https://example.com/mobilelivecaster/privacy",
          category: "Photo & Video",
          releaseNotes: "Initial public release candidate with mobile VTuber streaming tools.",
          reviewContactEmail: "support@example.com",
          ageRatingNotes: "No gambling, no mature content included.",
          appPrivacyNotes: "Collects only user-provided stream settings and local validation evidence."
        },
        playStore: {
          name: "MobileLiveCaster",
          shortDescription: "Mobile VTuber streaming studio",
          fullDescription:
            "MobileLiveCaster helps creators prepare mobile RTMPS streams with PNGTuber controls, mic processing, chat readout checks, and release validation evidence.",
          privacyPolicyUrl: "https://example.com/mobilelivecaster/privacy",
          supportEmail: "support@example.com",
          category: "Video Players & Editors",
          releaseNotes: "Initial public release candidate with mobile VTuber streaming tools.",
          dataSafetyNotes: "Stream keys stay in secure device storage and release evidence redacts sensitive values.",
          contentRatingNotes: "No gambling, no monetized loot, no mature content included."
        },
        screenshots: [
          {
            platform: "ios",
            device: "iPhone 15 Pro Max",
            path: ".artifacts/store-approval-test/ios-store.png",
            source: screenshotSource,
            ...(screenshotSource === "realDevice"
              ? { osVersion: "iOS 18.5", appBuild: screenshotAppBuild, capturedAt: screenshotCapturedAt }
              : {})
          },
          {
            platform: "android",
            device: "Pixel 8 Pro",
            path: ".artifacts/store-approval-test/android-store.png",
            source: screenshotSource,
            ...(screenshotSource === "realDevice"
              ? { osVersion: "Android 15", appBuild: screenshotAppBuild, capturedAt: screenshotCapturedAt }
              : {})
          }
        ],
        reviewDocuments: [
          { kind: "submissionReview", path: ".artifacts/store-approval-test/submission-review.md" }
        ]
      },
      null,
      2
    )
  );
  writeFile(
    storeSubmissionChecklistPath,
    JSON.stringify(
      {
        reportVersion: 1,
        app: "MobileLiveCaster",
        type: "store-submission-checklist-manifest",
        generatedAt: new Date().toISOString(),
        git: {
          commit: currentCommit(),
          branch: "main",
          dirty: true,
          statusShort: " M scripts/verify-store-submission-approval.test.mjs"
        },
        metadata: metadataRecord(),
        screenshots: [
          screenshotRecord(
            "ios",
            "iPhone 15 Pro Max",
            ".artifacts/store-approval-test/ios-store.png",
            screenshotSource,
            screenshotAppBuild,
            screenshotCapturedAt
          ),
          screenshotRecord(
            "android",
            "Pixel 8 Pro",
            ".artifacts/store-approval-test/android-store.png",
            screenshotSource,
            screenshotAppBuild,
            screenshotCapturedAt
          )
        ],
        reviewDocuments: [reviewDocumentRecord()]
      },
      null,
      2
    )
  );
}

function writeDistributionFixture() {
  writeFile(".artifacts/store-approval-test/app-release.aab", androidAabBytes());
  writeFile(".artifacts/store-approval-test/MobileLiveCaster.ipa", iosIpaBytes());
  writeFile(
    distributionArtifactManifestPath,
    JSON.stringify(
      {
        reportVersion: 1,
        app: "MobileLiveCaster",
        type: "distribution-artifact-manifest",
        generatedAt: new Date().toISOString(),
        git: {
          commit: currentCommit(),
          branch: "main",
          dirty: true,
          statusShort: " M scripts/verify-store-submission-approval.test.mjs"
        },
        artifacts: [
          distributionManifestRecord("android", "aab", ".artifacts/store-approval-test/app-release.aab"),
          distributionManifestRecord("ios", "ipa", ".artifacts/store-approval-test/MobileLiveCaster.ipa")
        ]
      },
      null,
      2
    )
  );
}

function writeStoreReleaseFixture() {
  const startedAt = new Date(Date.now() - 2_000).toISOString();
  const finishedAt = new Date().toISOString();
  writeFile(
    storeReleaseReportPath,
    JSON.stringify(
      {
        reportVersion: 1,
        app: "MobileLiveCaster",
        type: storeReleaseReportType,
        status: "passed",
        mode: "execute",
        startedAt,
        finishedAt,
        durationMs: Date.parse(finishedAt) - Date.parse(startedAt),
        platforms: ["android", "ios"],
        git: {
          commit: currentCommit(),
          branch: "main",
          dirty: false,
          statusShort: ""
        },
        options: {
          allowDirty: false,
          allowCommitMismatch: false,
          skipEnv: false,
          skipBuild: false
        },
        artifacts: {
          distributionManifest: distributionManifestSummary(distributionArtifactManifestPath)
        },
        steps: [
          storeReleaseStep("verify-env", "npm run android:verify-release-env"),
          storeReleaseStep("android", "npm run android:bundleRelease"),
          storeReleaseStep("verify-env", "npm run ios:verify-release-env"),
          storeReleaseStep("ios", "npm run ios:archive:release"),
          storeReleaseStep("ios", "npm run ios:export:release"),
          storeReleaseStep("distribution", "npm run release:distribution-manifest")
        ],
        error: null
      },
      null,
      2
    )
  );
}

function writeDashboardEvidenceFixture({ checkedAt = capturedAt } = {}) {
  writeFile(".artifacts/store-approval-test/youtube-dashboard.png", dashboardPngBytes);
  writeFile(".artifacts/store-approval-test/twitch-dashboard.png", dashboardPngBytes);
  writeFile(
    ".artifacts/store-approval-test/youtube-dashboard.json",
    JSON.stringify({
      platform: "youtube",
      broadcastId: "ytBroadcast9xYz",
      streamId: "ytStream8aBc",
      channelId: "UCMobileLiveCaster",
      broadcastStatus: "live",
      streamStatus: "active",
      checkedAt
    })
  );
  writeFile(
    ".artifacts/store-approval-test/twitch-dashboard.json",
    JSON.stringify({
      platform: "twitch",
      broadcasterId: "123456789",
      broadcasterLogin: "mobilelivecaster",
      streamId: "987654321",
      liveStatus: "live",
      checkedAt
    })
  );
  writeFile(
    dashboardEvidenceManifestPath,
    JSON.stringify(
      {
        reportVersion: 1,
        app: "MobileLiveCaster",
        type: "platform-dashboard-evidence-manifest",
        generatedAt: new Date().toISOString(),
        git: {
          commit: currentCommit(),
          branch: "main",
          dirty: true,
          statusShort: " M scripts/verify-store-submission-approval.test.mjs"
        },
        artifacts: [
          dashboardScreenshotRecord("youtube", ".artifacts/store-approval-test/youtube-dashboard.png"),
          dashboardScreenshotRecord("twitch", ".artifacts/store-approval-test/twitch-dashboard.png"),
          dashboardStatusJsonRecord("youtube", ".artifacts/store-approval-test/youtube-dashboard.json"),
          dashboardStatusJsonRecord("twitch", ".artifacts/store-approval-test/twitch-dashboard.json")
        ]
      },
      null,
      2
    )
  );
}

function writeUiEvidenceFile() {
  writeFile(
    ".artifacts/store-approval-test/ui-evidence.json",
    JSON.stringify(
      {
        reportVersion: 1,
        app: "MobileLiveCaster",
        type: "browser-ui-verification",
        status: "passed",
        target: "http://127.0.0.1:5173/",
        finishedAt: new Date().toISOString(),
        git: {
          commit: currentCommit(),
          dirty: true
        },
        viewports: [
          {
            name: "desktop",
            horizontalOverflow: false,
            screenshot: artifactRecord("ui", ".artifacts/mobile-live-caster-desktop.png"),
            requiredTextChecks: requiredTextChecks(),
            quickTextInteraction: quickTextInteraction("desktop")
          },
          {
            name: "mobile",
            horizontalOverflow: false,
            screenshot: artifactRecord("ui", ".artifacts/mobile-live-caster-mobile.png"),
            requiredTextChecks: requiredTextChecks(),
            quickTextInteraction: quickTextInteraction("mobile")
          }
        ]
      },
      null,
      2
    )
  );
}

function readStoreManifest() {
  return JSON.parse(readFileSync(storeSubmissionChecklistPath, "utf8"));
}

function distributionArtifactRecords() {
  return [
    artifactRecord("distribution", distributionArtifactManifestPath),
    artifactRecord("distribution", ".artifacts/store-approval-test/app-release.aab"),
    artifactRecord("distribution", ".artifacts/store-approval-test/MobileLiveCaster.ipa")
  ];
}

function dashboardEvidenceRecords() {
  return [
    artifactRecord("dashboard", dashboardEvidenceManifestPath),
    artifactRecord("dashboard", ".artifacts/store-approval-test/youtube-dashboard.png"),
    artifactRecord("dashboard", ".artifacts/store-approval-test/twitch-dashboard.png"),
    artifactRecord("dashboard", ".artifacts/store-approval-test/youtube-dashboard.json"),
    artifactRecord("dashboard", ".artifacts/store-approval-test/twitch-dashboard.json")
  ];
}

function physicalDevicePreflightGateRecord() {
  const preflight = JSON.parse(readFileSync(physicalDevicePreflightPath, "utf8"));
  const steps = Array.isArray(preflight.runbook?.steps) ? preflight.runbook.steps : [];
  return {
    label: "Verify physical device preflight",
    command: `read ${physicalDevicePreflightPath}`,
    status: "passed",
    startedAt: new Date(Date.now() - 1_000).toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: 1,
    exitCode: 0,
    error: null,
    evidence: {
      path: physicalDevicePreflightPath,
      sha256: fileSha256(physicalDevicePreflightPath),
      generatedAt: preflight.generatedAt,
      mode: preflight.mode,
      androidDeviceCount: preflight.platforms?.android?.devices?.length || 0,
      iosDeviceCount: preflight.platforms?.ios?.devices?.length || 0,
      runbook: {
        summary: preflight.runbook?.summary || "",
        stepCount: steps.length,
        readyStepCount: steps.filter((step) => step?.status === "ready-to-run" && step?.deviceReady === true).length,
        waitingStepCount: steps.filter((step) => step?.status === "waiting-for-device" || step?.deviceReady !== true).length,
        stepIds: steps.map((step) => String(step?.id || "")).filter(Boolean)
      }
    }
  };
}

function distributionManifestRecord(platform, kind, path) {
  const content = readFileSync(path);
  const zipEntryInfo =
    platform === "android"
      ? { zipEntryCount: 3, requiredZipEntries: ["BundleConfig.pb", "base/manifest/AndroidManifest.xml"] }
      : { zipEntryCount: 2, requiredZipEntries: ["Payload/*.app/Info.plist"] };
  return {
    platform,
    kind,
    path,
    basename: path.split("/").at(-1),
    ...zipEntryInfo,
    bytes: content.byteLength,
    sha256: createHash("sha256").update(content).digest("hex")
  };
}

function distributionManifestSummary(path) {
  const content = readFileSync(path);
  const manifest = JSON.parse(content.toString("utf8"));
  return {
    path,
    bytes: content.byteLength,
    sha256: createHash("sha256").update(content).digest("hex"),
    artifactCount: Array.isArray(manifest.artifacts) ? manifest.artifacts.length : 0,
    artifacts: (manifest.artifacts || []).map((artifact) => ({
      platform: artifact.platform,
      kind: artifact.kind,
      path: artifact.path,
      bytes: artifact.bytes,
      sha256: artifact.sha256
    }))
  };
}

function storeReleaseStep(type, command) {
  return {
    type,
    command,
    status: "passed",
    startedAt: new Date(Date.now() - 1_000).toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: 1,
    exitCode: 0,
    error: null
  };
}

function dashboardScreenshotRecord(platform, path) {
  const content = readFileSync(path);
  const dimensions = pngDimensions(content);
  return {
    platform,
    kind: "screenshot",
    path,
    basename: path.split("/").at(-1),
    width: dimensions.width,
    height: dimensions.height,
    capturedAt,
    bytes: content.byteLength,
    sha256: createHash("sha256").update(content).digest("hex")
  };
}

function dashboardStatusJsonRecord(platform, path) {
  const content = readFileSync(path);
  return {
    platform,
    kind: "statusJson",
    path,
    basename: path.split("/").at(-1),
    checkedAt: JSON.parse(content.toString("utf8")).checkedAt,
    statusSummary:
      platform === "youtube"
        ? "broadcast:live:ytBroadcast9xYz stream:active:ytStream8aBc channel:UCMobileLiveCaster"
        : "live:live channel:123456789/mobilelivecaster stream:987654321",
    bytes: content.byteLength,
    sha256: createHash("sha256").update(content).digest("hex")
  };
}

function metadataRecord() {
  return record("store-submission-metadata", ".artifacts/store-approval-test/submission-metadata.json");
}

function reviewDocumentRecord() {
  return record("submissionReview", ".artifacts/store-approval-test/submission-review.md");
}

function screenshotRecord(platform, device, path, source, screenshotAppBuild = appBuild, screenshotCapturedAt = capturedAt) {
  const content = readFileSync(path);
  const dimensions = pngDimensions(content);
  return {
    platform,
    kind: "screenshot",
    device,
    locale: "ja-JP",
    role: "store",
    source,
    ...(source === "realDevice"
      ? {
          osVersion: platform === "ios" ? "iOS 18.5" : "Android 15",
          appBuild: screenshotAppBuild,
          capturedAt: screenshotCapturedAt
        }
      : {}),
    path,
    basename: path.split("/").at(-1),
    width: dimensions.width,
    height: dimensions.height,
    bytes: content.byteLength,
    sha256: createHash("sha256").update(content).digest("hex")
  };
}

function record(kind, path) {
  const content = readFileSync(path);
  return {
    kind,
    path,
    basename: path.split("/").at(-1),
    bytes: content.byteLength,
    sha256: createHash("sha256").update(content).digest("hex")
  };
}

function pngWithDimensions(width, height) {
  return createRgbaPngFixture(width, height);
}

function pngDimensions(content) {
  return {
    width: content.readUInt32BE(16),
    height: content.readUInt32BE(20)
  };
}

function androidAabBytes({ marker = 0x5a } = {}) {
  return zipArtifactBytes([
    { name: "BundleConfig.pb", data: Buffer.from("bundle config") },
    { name: "base/manifest/AndroidManifest.xml", data: Buffer.from("<manifest />") },
    { name: "base/dex/classes.dex", size: minimumDistributionArtifactBytes, marker }
  ]);
}

function iosIpaBytes({ marker = 0x49 } = {}) {
  return zipArtifactBytes([
    { name: "Payload/MobileLiveCaster.app/Info.plist", data: Buffer.from("<plist />") },
    { name: "Payload/MobileLiveCaster.app/MobileLiveCaster", size: minimumDistributionArtifactBytes, marker }
  ]);
}

function zipArtifactBytes(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const data = entry.data || Buffer.alloc(entry.size || 0, entry.marker || 0x5a);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDirectory, eocd]);
}

function artifactRecord(group, path) {
  const content = readFileSync(path);
  return {
    group,
    path,
    bytes: content.byteLength,
    sha256: createHash("sha256").update(content).digest("hex")
  };
}

function requiredTextChecks() {
  return requiredBrowserUiTextChecks.map((text) => ({ text, count: 1 }));
}

function quickTextInteraction(viewportName) {
  const text = `ui-proof-${viewportName}`;
  return {
    text,
    programText: text,
    previewText: text
  };
}

function fileSha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function currentCommit() {
  return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
}

function runApproval(args) {
  return spawnSync(process.execPath, ["scripts/verify-store-submission-approval.mjs", ...args], { encoding: "utf8" });
}

function writeReport(path, report) {
  writeFile(path, JSON.stringify(report, null, 2));
}

function writeFile(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function snapshotFiles(paths) {
  for (const path of paths) {
    fileBackups.set(path, existsSync(path) ? readFileSync(path) : null);
  }
}

function restoreFiles() {
  for (const [path, content] of fileBackups.entries()) {
    rmSync(path, { force: true });
    if (content === null) {
      continue;
    } else {
      writeFile(path, content);
    }
  }
}
