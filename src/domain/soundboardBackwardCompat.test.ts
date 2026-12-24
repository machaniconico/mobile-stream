// S7 independent acceptance tests (SPEC §2.6, §6.4). Locked before implementation.
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCommercialReleaseGate, formatCommercialReleaseGate } from "./commercialReleaseGate";
import { createEvidencePersistenceSnapshot } from "./evidencePersistence";
import { createDefaultStudioProfile, type StudioProfile } from "./profiles";
import { createPublicLaunchChecklist } from "./publicLaunchChecklist";
import { createReadinessReport } from "./readiness";
import { createDefaultScene } from "./scene";
import { normalizeSoundboardProfile } from "./soundboard";
import { createStreamDiagnostics } from "./streamDiagnostics";
import { createStreamStartPreflightReport } from "./streamStartPreflight";
import { initialStreamState } from "./streamState";
import { createSupportBundle, serializeSupportBundle } from "./supportBundle";

const NOW = new Date("2026-06-23T00:00:00.000Z");
const SECRET_LABEL = "秘密ラベル";
const SECRET_CHECKSUM = "deadc0de";

const clip = (kind: "bgm" | "se", index: number) => ({
  id: `sb-${kind}-private${index}`,
  label: `${SECRET_LABEL}${kind}${index}`,
  durationMs: kind === "bgm" ? 5000 : 500,
  sampleRate: 48000,
  channels: 2,
  byteLength: 96000,
  checksum: SECRET_CHECKSUM
});

const maxSoundboard = () =>
  normalizeSoundboardProfile({
    bgm: {
      volume: 1, muted: true, loop: false, fadeInMs: 5000, fadeOutMs: 5000,
      selectedTrackId: "sb-bgm-private0",
      userTracks: [0, 1, 2].map((i) => clip("bgm", i))
    },
    se: {
      volume: 0.1,
      muted: true,
      pads: Array.from({ length: 8 }, (_, i) => ({
        id: `pad-user-private${i}`,
        label: `${SECRET_LABEL}pad${i}`,
        volume: 0.5,
        source: { kind: "user", clip: clip("se", i) }
      }))
    },
    duckBgm: false
  });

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

const pair = () => {
  const base = createDefaultStudioProfile();
  const loaded: StudioProfile = { ...base, soundboard: maxSoundboard() };
  return { base, loaded };
};

describe("soundboard backward compatibility", () => {
  beforeAll(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterAll(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.doUnmock("react-native");
  });

  it("SB-BC-01 support bundle output ignores soundboard content", () => {
    const { base, loaded } = pair();
    expect(loaded.soundboard.se.pads).toHaveLength(16);
    const plain = serializeSupportBundle(reports(base).bundle);
    const full = serializeSupportBundle(reports(loaded).bundle);
    expect(full).toBe(plain);
    for (const secret of [SECRET_LABEL, "sb-bgm-private", "sb-se-private", SECRET_CHECKSUM]) {
      expect(full).not.toContain(secret);
    }
  });

  it("SB-BC-02 preflight issues ignore soundboard content", () => {
    const { base, loaded } = pair();
    expect(reports(loaded).preflight.issues).toEqual(reports(base).preflight.issues);
  });

  it("SB-BC-03 readiness keeps soundboard in the sanitized profile", () => {
    const { base, loaded } = pair();
    const full = reports(loaded).readiness;
    expect(full.sanitizedProfile.soundboard).toEqual(loaded.soundboard);
    expect(full.canStart).toBe(reports(base).readiness.canStart);
  });

  it("SB-BC-04 launch gates ignore soundboard content", () => {
    const outputs = (profile: StudioProfile) => {
      const { preflight, diagnostics, bundle } = reports(profile);
      const gate = createCommercialReleaseGate(bundle, { now: NOW });
      return {
        gate,
        gateText: formatCommercialReleaseGate(gate),
        checklist: createPublicLaunchChecklist({
          preflight,
          diagnostics,
          platformPublishingFreshness: {
            status: "fresh", platformLabel: "YouTube", checkedAt: NOW.toISOString(), ageMinutes: 0,
            summary: "fresh", recommendation: "keep"
          },
          profile
        })
      };
    };
    const { base, loaded } = pair();
    expect(outputs(loaded)).toEqual(outputs(base));
  });

  it("SB-BC-05 secure profile store round-trips soundboard", async () => {
    let stored: string | null = null;
    vi.resetModules();
    vi.doMock("react-native", () => ({
      NativeModules: {
        LiveCasterSecureStore: {
          saveProfile: async (json: string) => { stored = json; return true; },
          loadProfile: async () => stored,
          clearProfile: async () => { stored = null; return true; }
        }
      }
    }));
    const store = await import("../mobile/secureProfileStore");
    const { loaded } = pair();
    await store.saveSecureProfile(loaded);
    expect((await store.loadSecureProfile())?.soundboard).toEqual(loaded.soundboard);

    const legacy = JSON.parse(JSON.stringify(createDefaultStudioProfile()));
    delete legacy.soundboard;
    stored = JSON.stringify(legacy);
    expect((await store.loadSecureProfile())?.soundboard).toEqual(createDefaultStudioProfile().soundboard);
  });

  it("SB-BC-06 web local store round-trips soundboard", async () => {
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); }
    });
    const store = await import("../storage/localStore");
    const { loaded } = pair();
    store.saveProfile(loaded);
    expect(store.loadProfile()?.soundboard).toEqual(loaded.soundboard);

    const legacy = JSON.parse(JSON.stringify(createDefaultStudioProfile()));
    delete legacy.soundboard;
    expect(values.size).toBe(1);
    values.set([...values.keys()][0], JSON.stringify(legacy));
    expect(store.loadProfile()?.soundboard).toEqual(createDefaultStudioProfile().soundboard);
  });

  it("SB-BC-07 repository contains no audio assets", () => {
    const skipped = new Set([
      ".git", "node_modules", ".omc", ".gradle", ".cxx", "build", "dist", "Pods", "DerivedData", "vendor"
    ]);
    const audio = /\.(wav|mp3|ogg|m4a|aac|flac|aiff?|opus)$/i;
    const found: string[] = [];
    let scanned = 0;
    const walk = (directory: string) => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (!skipped.has(entry.name)) walk(`${directory}/${entry.name}`);
        } else {
          scanned++;
          if (audio.test(entry.name)) found.push(`${directory}/${entry.name}`);
        }
      }
    };
    walk(fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, ""));
    expect(scanned).toBeGreaterThan(100);
    expect(found).toEqual([]);
  });
});
