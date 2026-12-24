// S7 independent acceptance tests (SPEC §7.1 TR-BC). Locked before implementation.
// Fixed here where SPEC is silent:
//   createLocalTestRecordingController is a named export of
//   src/native/localTestRecordingController.ts taking { engine?, getProfile, now }.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createLocalTestRecordingController } from "../native/localTestRecordingController";
import type { LiveCasterNative } from "../native/LiveCasterNative";
import { MockLiveCaster } from "../native/MockLiveCaster";
import { createCommercialReleaseGate, formatCommercialReleaseGate } from "./commercialReleaseGate";
import { createEvidencePersistenceSnapshot } from "./evidencePersistence";
import { createDefaultStudioProfile, normalizeStudioProfile, type StudioProfile } from "./profiles";
import { createPublicLaunchChecklist } from "./publicLaunchChecklist";
import { createReadinessReport } from "./readiness";
import { createDefaultScene } from "./scene";
import { createStreamDiagnostics } from "./streamDiagnostics";
import { createStreamStartPreflightReport } from "./streamStartPreflight";
import { initialStreamState } from "./streamState";
import { createSupportBundle, serializeSupportBundle } from "./supportBundle";

const NOW = new Date("2026-06-23T00:00:00.000Z");
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const root = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");

const SKIPPED = new Set([
  ".git", "node_modules", ".omc", ".gradle", ".cxx", "build", "dist", "Pods", "DerivedData", "vendor", ".artifacts"
]);

const walk = (directory: string, visit: (path: string, name: string) => void) => {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIPPED.has(entry.name)) walk(`${directory}/${entry.name}`, visit);
    } else {
      visit(`${directory}/${entry.name}`, entry.name);
    }
  }
};

const scene = createDefaultScene();

const reports = (profile: StudioProfile) => {
  const readiness = createReadinessReport(scene, profile);
  const preflight = createStreamStartPreflightReport({ readiness, streamStatus: "idle" });
  const diagnostics = createStreamDiagnostics(
    scene,
    profile,
    readiness,
    { state: initialStreamState, health: initialStreamState.health, nativeRuntime: null },
    [],
    [],
    []
  );
  const bundle = createSupportBundle({
    scene,
    profile,
    readiness,
    preflight,
    diagnostics,
    evidencePersistence: createEvidencePersistenceSnapshot({
      validationRuns: { status: "ready", pendingCount: 0, message: "" },
      sessionSummaries: { status: "ready", pendingCount: 0, message: "" }
    }),
    now: NOW
  });
  return { readiness, preflight, diagnostics, bundle };
};

describe("local test recording backward compatibility", () => {
  beforeAll(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it("TR-BC-01 adds no studio profile keys", () => {
    for (const profile of [createDefaultStudioProfile(), normalizeStudioProfile(createDefaultStudioProfile())]) {
      expect(Object.keys(profile).filter((key) => /recording|testRecord|localTest|clip/i.test(key))).toEqual([]);
      expect(Object.keys(profile.broadcastMixer).sort()).toEqual(["appAudio", "chatReadout", "mic"]);
    }
  });

  it("TR-BC-02 keeps diagnostics, evidence and storage sources unaware of test recording", () => {
    for (const file of [
      "./supportBundle.ts", "./commercialReleaseGate.ts", "./publicLaunchChecklist.ts",
      "./streamStartPreflight.ts", "./streamDiagnostics.ts", "./streamSessionLog.ts", "./readiness.ts",
      "./evidencePersistence.ts", "./profiles.ts", "../storage/localStore.ts", "../mobile/secureProfileStore.ts"
    ]) {
      expect(read(file), file).not.toMatch(/localTestRecording|testRecording/i);
    }
  });

  it("TR-BC-03 keeps generated reports free of test recording content", () => {
    const { preflight, diagnostics, bundle } = reports(createDefaultStudioProfile());
    const gate = createCommercialReleaseGate(bundle, { now: NOW });
    const checklist = createPublicLaunchChecklist({
      preflight,
      diagnostics,
      platformPublishingFreshness: {
        status: "fresh", platformLabel: "YouTube", checkedAt: NOW.toISOString(), ageMinutes: 0,
        summary: "fresh", recommendation: "keep"
      },
      profile: createDefaultStudioProfile()
    });
    for (const output of [
      serializeSupportBundle(bundle),
      formatCommercialReleaseGate(gate),
      JSON.stringify(checklist),
      JSON.stringify(preflight.issues)
    ]) {
      expect(output).not.toMatch(/tr-[a-z0-9]+-[a-z0-9]+|テスト録画|test.?record/i);
    }
  });

  it("TR-BC-04 adds only an optional engine port to the native contract", () => {
    const source = read("../native/LiveCasterNative.ts");
    expect(source).toContain("readonly localTestRecorder?: LocalTestRecordingEngine");
    const lines = source.split("\n").filter((line) => /^\s*nativeRuntime\?:/.test(line));
    expect(lines.map((line) => line.trim())).toEqual([
      "nativeRuntime?: (NativeRuntimeTelemetry & { soundboard?: unknown }) | null;"
    ]);
  });

  it("TR-BC-05 reports unsupported when the native engine has no recorder", async () => {
    const full = new MockLiveCaster();
    const legacy: LiveCasterNative = {
      getSnapshot: () => full.getSnapshot(),
      subscribe: (listener) => full.subscribe(listener),
      getDeviceCapabilities: () => full.getDeviceCapabilities(),
      inspectEncoder: (profile) => full.inspectEncoder(profile),
      prepare: (...args) => full.prepare(...args),
      cancelPrepare: (id) => full.cancelPrepare(id),
      start: () => full.start(),
      stop: () => full.stop(),
      reconnect: () => full.reconnect(),
      updateScene: (...args) => full.updateScene(...args),
      updateQuality: (profile) => full.updateQuality(profile)
    };
    expect(legacy.localTestRecorder).toBeUndefined();
    const controller = createLocalTestRecordingController({
      engine: legacy.localTestRecorder,
      getProfile: () => createDefaultStudioProfile(),
      now: () => 1000
    });
    expect(controller.getState().capability.supported).toBe(false);
    await expect(controller.start(15000)).resolves.toEqual({ ok: false, code: "not-supported" });
    await expect(controller.abort("privacy-shield")).resolves.toEqual({ ok: true });
  });

  it("TR-BC-06 new phase 1 sources never persist", () => {
    for (const file of [
      "./localTestRecording.ts", "./localTestRecordingView.ts", "./programCaptureDrawList.ts",
      "../native/LocalTestRecordingEngine.ts", "../native/MockLocalTestRecordingEngine.ts",
      "../native/localTestRecordingController.ts", "../native/useLocalTestRecordingController.ts",
      "../app/WebLocalTestRecordingEngine.ts", "../app/programCaptureSurface.ts",
      "../screens/LocalTestRecordingPanel.tsx", "../mobile/MobileLocalTestRecordingPanel.tsx"
    ]) {
      expect(read(file), file).not.toMatch(/localStorage|sessionStorage|indexedDB|AsyncStorage|document\.cookie/);
    }
  });

  it("TR-BC-07 repository contains no video assets", () => {
    const video = /\.(mp4|webm|mov|mkv|m4v|3gp|avi|flv)$/i;
    const found: string[] = [];
    let scanned = 0;
    walk(root, (path, name) => {
      scanned++;
      if (video.test(name)) found.push(path);
    });
    expect(scanned).toBeGreaterThan(100);
    expect(found).toEqual([]);
  });

  it("TR-BC-08 has no disabled or focused local test recording tests", () => {
    // Assembled from parts so this file does not match its own rule.
    const disabled = new RegExp(["\\b(test|it|describe)\\.", "skip\\b"].join(""));
    const focused = new RegExp(["\\.", "only\\("].join(""));
    const offenders: string[] = [];
    let checked = 0;
    for (const directory of ["src", "scripts"]) {
      walk(`${root}/${directory}`, (path, name) => {
        if (!/localTestRecording|LocalTestRecording|programCapture/.test(name)) return;
        checked++;
        const source = readFileSync(path, "utf8");
        if (disabled.test(source) || focused.test(source)) offenders.push(path);
      });
    }
    expect(checked).toBeGreaterThanOrEqual(8);
    expect(offenders).toEqual([]);
  });
});
