// PR 5 acceptance tests (SPEC section 7.7): layered-rig memory policy and frame coordinator.
//
// The Swift harness (scripts/fixtures/native-ios-layered-rig-pr5/coordinator/main.swift) is compiled together with the
// production Swift files below (no Metal) and executed once. It prints one `PASS <id>` / `FAIL <id> <detail>`
// line per case; every id is registered here as its own `it`, and the id set is checked for exact equality.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const upload = join(root, "ios", "MobileLiveCasterBroadcastUpload");
const harness = join(root, "scripts", "fixtures", "native-ios-layered-rig-pr5", "coordinator", "main.swift");
const sources = ["SourcePayload", "PoseChannel", "MemoryPolicy", "FrameCoordinator", "SecondaryMotion"].map(
  (part) => join(upload, `BroadcastLayeredRig${part}.swift`)
);
const hasSwiftToolchain = process.platform === "darwin"
  && spawnSync("xcrun", ["--sdk", "macosx", "--find", "swiftc"]).status === 0;
const contractFixture = join(root, "src", "domain", "__fixtures__", "layered-rig-package-contract.json");
const secondaryMotionFixture = join(root, "src", "domain", "__fixtures__", "layered-rig-secondary-motion.json");

const cases = [
  ["SW-M1", "memory: estimates a typical package"],
  ["SW-M2", "memory: estimates the reduced output"],
  ["SW-M3", "memory: a contract-maximum package exceeds the budget"],
  ["SW-M4", "memory: admits exactly at the budget"],
  ["SW-M5", "memory: requires the reserve on top of the estimate"],
  ["SW-M6", "memory: saturates on overflow"],
  ["SW-M7", "memory: measures a package from rig.json"],
  ["SW-M8", "memory: output and readback byte sizes"],
  ["SW-M9", "memory: target tier table"],
  ["SW-M10", "memory: escalates immediately"],
  ["SW-M11", "memory: sustained warning reduces after five seconds"],
  ["SW-M12", "memory: recovers only after a continuous hold"],
  ["SW-M13", "memory: a relapse restarts the recovery hold"],
  ["SW-M14", "memory: recovery lands on the worst target seen during the hold"],
  ["SW-M15", "memory: tier wire names and ordering"],
  ["SW-M16", "memory: default limits"],
  ["SW-F1", "coordinator: stays idle without a rig"],
  ["SW-F2", "coordinator: loads then publishes the first frame"],
  ["SW-F3", "coordinator: returns nothing for another binding"],
  ["SW-F4", "coordinator: public calls never wait for the worker"],
  ["SW-F5", "coordinator: spaces render starts by the minimum interval"],
  ["SW-F6", "coordinator: renders only on demand"],
  ["SW-F7", "coordinator: coalesces requests during a render"],
  ["SW-F8", "coordinator: skips re-rendering an unchanged still pose"],
  ["SW-F9", "coordinator: publishes only after render returns"],
  ["SW-F10", "coordinator: keeps at most two live output frames"],
  ["SW-F11", "coordinator: never runs two renders at once"],
  ["SW-F12", "coordinator: published frames stay unchanged"],
  ["SW-F13", "coordinator: discards in-flight work when the binding changes"],
  ["SW-F14", "coordinator: shares resources for the same binding"],
  ["SW-F15", "coordinator: releases the backend when the rig leaves the scene"],
  ["SW-F16", "coordinator: releaseResources invalidates everything immediately"],
  ["SW-F17", "coordinator: reports the inspection or load failure code"],
  ["SW-F18", "coordinator: retries a failed load after three seconds"],
  ["SW-F19", "coordinator: retries immediately for a new binding"],
  ["SW-F20", "coordinator: rejects a package whose digest differs from the hash"],
  ["SW-F21", "coordinator: refuses to load beyond the memory budget"],
  ["SW-F22", "coordinator: reports an unavailable GPU"],
  ["SW-F23", "coordinator: recovers from a render failure with a new backend"],
  ["SW-F24", "coordinator: a warning stops new loads but keeps a loaded rig running"],
  ["SW-F25", "coordinator: reduces resolution and rate under sustained pressure"],
  ["SW-F26", "coordinator: restores resolution and rate after the recovery hold"],
  ["SW-F27", "coordinator: stops the rig on critical pressure"],
  ["SW-F28", "coordinator: degrades strictly in order"],
  ["SW-F29", "coordinator: reloads after recovering from a stop"],
  ["SW-F30", "coordinator: applies the memory floors without OS events"],
  ["SW-F31", "coordinator: finishes an in-flight load under warning and drops it under critical"],
  ["SW-F32", "coordinator: renders the accepted channel pose"],
  ["SW-F33", "coordinator: reads the pose channel only on the worker"],
  ["SW-F34", "coordinator: two compositors with one binding share the latest frame"],
  ["SW-F35", "coordinator: an outgoing compositor with another binding gets nothing"],
  ["SW-F36", "coordinator: evidence has exactly the sixteen keys"],
  ["SW-F37", "coordinator: backend callbacks run outside the lock"],
  ["SW-F38", "coordinator: passes the monotonic time in seconds to render"],
  ["SW-F39", "coordinator: maps unexpected errors by phase"],
  ["SW-F40", "coordinator: probes memory at most once per second while stopped"],
  ["SW-F41", "placement: fits the rig inside the destination rect"],
  ["SW-S1", "sway: matches the shared Double states and Float32 uniforms"],
  ["SW-S2", "sway: preserves timestamp, clamp, and convergence boundaries"],
  ["SW-S3", "sway: agrees across intermediate display rates"],
  ["SW-S4", "coordinator sway: renders motion and a final zero on demand"],
  ["SW-S5", "coordinator sway: drops in-flight output on a same-package source switch"],
  ["SW-S6", "coordinator sway: preserves motion on resize and resets on backend loss"],
  ["SW-S7", "coordinator sway: skips busy output without committing an unseen pose"],
  ["SW-S8", "coordinator: keeps the load failure retry delay across a same-binding source switch"]
];
const expectedIds = cases.map(([id]) => id);

// Always registered on every OS: guards that every SPEC id has a case in the harness source.
describe("native iOS layered-rig coordinator harness sources", () => {
  it("contains a harness case for every registered id", () => {
    expect(existsSync(harness), `missing harness: ${harness}`).toBe(true);
    const source = readFileSync(harness, "utf8");
    const missing = expectedIds.filter((id) => !source.includes(`report("${id}"`));
    expect(missing).toEqual([]);
    const declared = [...source.matchAll(/report\("(SW-[MFS]\d+)"/g)].map((match) => match[1]);
    expect(new Set(declared).size).toBe(declared.length);
    expect([...declared].sort()).toEqual([...expectedIds].sort());
    expect(expectedIds.filter((id) => id.startsWith("SW-M"))).toHaveLength(16);
    expect(expectedIds.filter((id) => id.startsWith("SW-F"))).toHaveLength(41);
    expect(source).not.toMatch(/\bimport\s+(UIKit|Metal)\b/);
  });
});

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options });
}

function buildMeasureContext(scratch) {
  const fixture = JSON.parse(readFileSync(contractFixture, "utf8"));
  const rig = fixture.base.rig;
  const rigJSON = JSON.stringify(rig);
  const pngByteLengths = fixture.layerIds.map((layerId) => {
    const entry = fixture.base.entries.find((candidate) => candidate.name === `${layerId}.png`);
    if (!entry) {
      throw new Error(`fixture entry for ${layerId}.png is missing`);
    }
    return entry.byteLength;
  });
  const area = (layer) => layer.rect.width * layer.rect.height;
  const expectedMeasure = {
    textureTexels: rig.layers.reduce((sum, layer) => sum + area(layer), 0),
    vertexCount: rig.layers.reduce((sum, layer) => sum + layer.vertices.length / 2, 0),
    triangleCount: rig.layers.reduce((sum, layer) => sum + layer.triangles.length / 3, 0),
    maxLayerTexels: Math.max(...rig.layers.map(area)),
    maxPngBytes: Math.max(...pngByteLengths),
    jsonBytes: Buffer.byteLength(rigJSON, "utf8")
  };
  return { scratch, rigJSON, pngByteLengths, expectedMeasure };
}

if (process.platform === "darwin") {
  describe.skipIf(!hasSwiftToolchain)("native iOS layered-rig coordinator", () => {
    let scratch;
    let status;
    let results = new Map();
    let runOutput = "";
    let finished = false;

    beforeAll(() => {
      scratch = mkdtempSync(join(tmpdir(), "mlc-layered-rig-coordinator-"));
      const sdk = run("xcrun", ["--sdk", "macosx", "--show-sdk-path"]).stdout.trim();
      const executable = join(scratch, "coordinator-harness");
      const compile = run(
        "xcrun",
        ["--sdk", "macosx", "swiftc", "-sdk", sdk, "-module-cache-path", join(scratch, "modules"), ...sources, harness, "-o", executable],
        { timeout: 150_000 }
      );
      status = compile.status;
      if (compile.status !== 0) {
        runOutput = `swiftc failed (status ${compile.status}, signal ${compile.signal}):\n${compile.stdout}\n${compile.stderr}`;
        return;
      }
      const contextPath = join(scratch, "context.json");
      writeFileSync(contextPath, JSON.stringify(buildMeasureContext(scratch)));
      const execution = run(executable, [contextPath, secondaryMotionFixture], { timeout: 180_000, killSignal: "SIGKILL" });
      status = execution.status;
      runOutput = `${execution.stdout}\n${execution.stderr}`;
      for (const line of execution.stdout.split("\n")) {
        const match = line.match(/^(PASS|FAIL) (\S+)(?: (.*))?$/);
        if (match) {
          results.set(match[2], { verdict: match[1], detail: match[3] ?? "" });
        }
      }
      finished = execution.stdout.split("\n").includes("coordinator-harness-done");
    }, 360_000);

    afterAll(() => {
      if (scratch) {
        rmSync(scratch, { recursive: true, force: true });
      }
    });

    it("builds the harness and runs it to completion", () => {
      expect(status, runOutput.slice(-4000)).toBe(0);
      expect(finished, `the harness stopped before finishing:\n${runOutput.slice(-4000)}`).toBe(true);
    });

    it("reports exactly the SPEC ids, each once", () => {
      expect([...results.keys()].sort()).toEqual([...expectedIds].sort());
      const reported = runOutput.split("\n").filter((line) => /^(PASS|FAIL) /.test(line)).length;
      expect(reported).toBe(expectedIds.length);
    });

    for (const [id, name] of cases) {
      it(`${id} ${name}`, () => {
        const result = results.get(id);
        expect(result, `no result for ${id}; harness output tail:\n${runOutput.slice(-2000)}`).toBeDefined();
        expect(`${result.verdict} ${id} ${result.detail}`.trim()).toBe(`PASS ${id}`);
      });
    }
  });
}
