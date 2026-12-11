#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const positive = (value) => Number.isFinite(value) && value > 0;
const atLeast = (value, minimum) => Number.isFinite(value) && value >= minimum;
const zero = (value) => value === 0;
const defaultBackend = "cubism-native-opengles";

// Mirrors hasManifestLive2DPoseProof and hasManifestLive2DRendererProof for Android.
export const poseCriteria = {
  sourceCount: (value, expected) => value === expected,
  posePayloadCount: atLeast,
  activePoseCount: atLeast,
  missingPoseCount: zero,
};

export const rendererCriteria = {
  rendererStatus: (value) => value === "ready",
  rendererBackend: (value) => value === defaultBackend,
  sdkAvailable: (value) => value === true,
  sdkCoreVersion: positive,
  sdkFingerprintVerified: (value) => value === true,
  sdkMode: (value) => value === "release",
  sdkReleaseTrustVerified: (value) => value === true,
  modelLoadedCount: atLeast,
  renderedSourceCount: atLeast,
  renderMissingCount: zero,
  renderFailureCount: zero,
  renderAttemptCount: positive,
  renderSuccessCount: positive,
  renderedPixelCount: positive,
  poseAppliedSourceCount: atLeast,
};

const evidenceTag = /^(?:(?:\d{4}-)?\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d+\s+(?:\d+\s+){0,2})?I\s+LiveCasterLive2DEvidence\s*:\s*|^I\/LiveCasterLive2DEvidence\s*(?:\(\s*\d+\))?\s*:\s*/u;

function evidenceLines(log) {
  const lines = log.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  const tagged = lines.filter((line) => evidenceTag.test(line));
  if (tagged.length > 0) return tagged.map((line) => line.replace(evidenceTag, ""));
  if (lines.some((line) => line.startsWith("{") || line.startsWith("["))) return lines;
  return [];
}

const sdkFields = [
  "sdkMode", "sdkAvailable", "sdkCoreVersion", "sdkFingerprintVerified",
  "sdkReleaseTrustVerified", "rendererBackend",
];

function verify(log, expected, expectedBackend) {
  const lines = evidenceLines(log);
  const selection = { index: null, count: lines.length };
  const rules = {};
  const failedCriteria = new Set();
  function record(name, passed, reason) {
    rules[name] = { passed, reason };
  }
  function invalidEvidence(error, details) {
    record("input", false, error);
    return { status: "failed", failedCriteria: ["evidence"], selection, rules, error, ...details };
  }
  if (lines.length === 0) return invalidEvidence("Missing LiveCasterLive2DEvidence line");

  const records = [];
  for (const [offset, line] of lines.entries()) {
    try {
      const entry = JSON.parse(line);
      if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
        throw new Error("Expected a JSON object");
      }
      records.push(entry);
    } catch {
      return invalidEvidence("Invalid LiveCasterLive2DEvidence JSON", { line, lineIndex: offset + 1 });
    }
  }
  record("input", true, "Every evidence line is a JSON object");

  const selectedOffset = records.findLastIndex((entry) => entry.rendererStatus === "ready");
  const evidence = records[selectedOffset];
  if (evidence) selection.index = selectedOffset + 1;
  record("selection", !!evidence, evidence
    ? `Selected the last ready evidence line (${selection.index})`
    : "No ready evidence line exists");
  if (!evidence) failedCriteria.add("rendererStatus");

  const criteria = expected === 0
    ? { sourceCount: poseCriteria.sourceCount }
    : {
        ...poseCriteria,
        ...rendererCriteria,
        rendererBackend: (value) => value === expectedBackend,
      };
  const gateFailures = evidence
    ? Object.entries(criteria).filter(([field, passes]) => !passes(evidence[field], expected)).map(([field]) => field)
    : [];
  for (const field of gateFailures) failedCriteria.add(field);
  const releaseBlocked = gateFailures.length === 2 &&
    gateFailures.includes("sdkMode") && gateFailures.includes("sdkReleaseTrustVerified");
  let gateReason = "Gate checks require a ready evidence line";
  if (evidence) {
    gateReason = gateFailures.length === 0
      ? "All applicable gate criteria passed"
      : `Failed gate criteria: ${gateFailures.join(", ")}${releaseBlocked ? " (the two release checks)" : ""}`;
  }
  record("gate", !!evidence && gateFailures.length === 0, gateReason);

  const renderFailures = [];
  const invalidStatuses = [];
  for (const [offset, entry] of records.entries()) {
    const index = offset + 1;
    if (entry.renderFailureCount > 0) renderFailures.push(`${index} (${entry.renderFailureCount})`);
    if (entry.rendererStatus !== "ready" && entry.rendererStatus !== "loading") {
      invalidStatuses.push(`${index} (${JSON.stringify(entry.rendererStatus) ?? "missing"})`);
    }
  }
  if (renderFailures.length > 0) failedCriteria.add("renderFailureCount");
  if (invalidStatuses.length > 0) failedCriteria.add("rendererStatus");
  record("renderFailures", renderFailures.length === 0, renderFailures.length > 0
    ? `Positive renderFailureCount on evidence lines ${renderFailures.join(", ")}`
    : "No evidence line reports a positive renderFailureCount");
  record("rendererStatuses", invalidStatuses.length === 0, invalidStatuses.length > 0
    ? `Invalid rendererStatus on evidence lines ${invalidStatuses.join(", ")}`
    : "Every rendererStatus is ready or loading");

  const final = records.at(-1);
  const { renderAttemptCount, renderSuccessCount } = final;
  const hasFinalCounts = Number.isFinite(renderAttemptCount) && Number.isFinite(renderSuccessCount);
  const pending = hasFinalCounts ? renderAttemptCount - renderSuccessCount : null;
  const fresh = pending !== null && pending <= 1;
  if (!fresh) failedCriteria.add("finalRenderFreshness");
  record("freshness", fresh, hasFinalCounts
    ? `Final line: ${renderAttemptCount} attempts - ${renderSuccessCount} successes = ${pending} (maximum 1 pending)`
    : "Final renderAttemptCount and renderSuccessCount must be finite numbers");

  const changedSdkFields = evidence ? sdkFields.filter((field) => evidence[field] !== final[field]) : [];
  const consistent = !!evidence && changedSdkFields.length === 0;
  if (changedSdkFields.length > 0) failedCriteria.add("sdkConsistency");
  let sdkReason = "SDK comparison requires a ready evidence line";
  if (evidence) {
    sdkReason = consistent
      ? "SDK fields match on the selected and final lines"
      : `Changed SDK fields: ${changedSdkFields.join(", ")}`;
  }
  record("sdkConsistency", consistent, sdkReason);

  const safetyPassed = renderFailures.length === 0 && invalidStatuses.length === 0 && fresh && consistent;
  let status = "failed";
  if (safetyPassed && gateFailures.length === 0) status = "release-proof";
  if (safetyPassed && releaseBlocked) status = "pipeline-proof-release-blocked";
  return { status, failedCriteria: [...failedCriteria], selection, rules, evidence };
}

function main() {
  const { values } = parseArgs({
    options: {
      evidence: { type: "string" },
      "expected-sources": { type: "string" },
      "expected-backend": { type: "string", default: defaultBackend },
      "report-json": { type: "string" },
    },
  });
  const expected = Number(values["expected-sources"]);
  let report;
  try {
    if (!values.evidence) throw new Error("--evidence=<path> is required");
    if (!/^\d+$/u.test(values["expected-sources"] ?? "") || !Number.isSafeInteger(expected)) {
      throw new Error("--expected-sources must be a nonnegative safe integer");
    }
    const expectedBackend = values["expected-backend"];
    if (expectedBackend !== defaultBackend && expectedBackend !== "cubism-native-metal") {
      throw new Error("--expected-backend must be cubism-native-opengles or cubism-native-metal");
    }
    report = verify(readFileSync(values.evidence, "utf8"), expected, expectedBackend);
  } catch (error) {
    report = { status: "failed", failedCriteria: ["input"], error: error.message };
  }
  const output = JSON.stringify(report, null, 2);
  if (values["report-json"] !== undefined) writeFileSync(values["report-json"], output + "\n");
  console.log(output);
  if (report.status === "failed") process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
