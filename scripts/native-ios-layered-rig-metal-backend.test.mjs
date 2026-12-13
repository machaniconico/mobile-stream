// PR 5 SPEC section 7.8 (SW-G1 .. SW-G8): the Metal frame backend, exercised on a real Metal device.
// The Swift harness (scripts/fixtures/native-ios-layered-rig-pr5/metal-backend/main.swift) prints one
// `PASS <id>` / `FAIL <id> <detail>` line per case; this file registers one `it` per id.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const upload = join(root, "ios", "MobileLiveCasterBroadcastUpload");
const harness = join(root, "scripts", "fixtures", "native-ios-layered-rig-pr5", "metal-backend", "main.swift");

// SPEC 7.8: PR 3's four files, the section 7.7 four files, the digest, and the Metal backend.
const sources = [
  "BroadcastLayeredRigPackageContract.swift",
  "BroadcastLayeredRigPose.swift",
  "BroadcastLayeredRigModel.swift",
  "BroadcastLayeredRigMetalRenderer.swift",
  "BroadcastLayeredRigSourcePayload.swift",
  "BroadcastLayeredRigPoseChannel.swift",
  "BroadcastLayeredRigMemoryPolicy.swift",
  "BroadcastLayeredRigFrameCoordinator.swift",
  "BroadcastLayeredRigPackageDigest.swift",
  "BroadcastLayeredRigMetalBackend.swift"
].map((name) => join(upload, name));

const cases = [
  ["SW-G1", "backend: loads a valid package and renders a 384 px frame"],
  ["SW-G2", "backend: resizes the output without reloading the model"],
  ["SW-G3", "backend: rejects invalid output sizes and stays usable"],
  ["SW-G4", "backend: inspection matches the reference measure and digest"],
  ["SW-G5", "backend: inspection refuses symlinked parent directories"],
  ["SW-G6", "backend: maps renderer errors to failure codes"],
  ["SW-G7", "backend: maps pose values onto the renderer pose"],
  ["SW-G8", "backend: releases and reloads"]
];

describe("native iOS layered-rig Metal backend", () => {
  it("ships a harness that reports every expected case id", () => {
    expect(existsSync(harness)).toBe(true);
    const source = readFileSync(harness, "utf8");
    for (const [id] of cases) {
      expect(source, id).toContain(`report("${id}")`);
    }
    expect(source).toContain("MTLCreateSystemDefaultDevice");
  });

  if (process.platform === "darwin") {
    const results = new Map();
    const reported = [];
    let directory;

    beforeAll(() => {
      directory = mkdtempSync(join(tmpdir(), "mlc-layered-rig-backend-"));
      const scratch = join(directory, "scratch");
      mkdirSync(scratch);
      const executable = join(directory, "layered-rig-backend-test");
      const options = { encoding: "utf8", timeout: 240_000, maxBuffer: 16 * 1024 * 1024 };
      const sdk = execFileSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], options).trim();
      execFileSync("xcrun", [
        "--sdk", "macosx", "swiftc", "-sdk", sdk, "-module-cache-path", join(directory, "modules"),
        ...sources, harness, "-o", executable
      ], options);
      let output;
      try {
        output = execFileSync(executable, [scratch], { ...options, timeout: 180_000 });
      } catch (error) {
        // A failing case must not hide the other cases: keep whatever the harness printed.
        output = `${error.stdout ?? ""}`;
        if (!/^(PASS|FAIL) SW-G\d+/m.test(output)) {
          throw error;
        }
      }
      for (const line of output.split("\n")) {
        const match = line.match(/^(PASS|FAIL) (\S+)(?: (.*))?$/);
        if (match) {
          reported.push(match[2]);
          results.set(match[2], { passed: match[1] === "PASS", detail: match[3] ?? "" });
        }
      }
    }, 480_000);

    afterAll(() => {
      if (directory) {
        rmSync(directory, { recursive: true, force: true });
      }
    });

    for (const [id, name] of cases) {
      it(`${id} ${name}`, () => {
        const result = results.get(id);
        expect(result, `${id} was not reported by the harness`).toBeDefined();
        expect(result?.passed, `${id} ${result?.detail ?? ""}`).toBe(true);
      });
    }

    it("reports exactly the expected case ids, each once", () => {
      expect([...reported].sort()).toEqual(cases.map(([id]) => id).sort());
    });
  }
});
