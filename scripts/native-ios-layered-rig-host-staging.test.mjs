// PR 5 SPEC §7.6 — Host package staging and scene handoff (behavioral, compiled with a real swiftc on macOS).
// The Swift harness lives in scripts/fixtures/native-ios-layered-rig-pr5/host-staging/main.swift and prints one
// `PASS <id>` / `FAIL <id> <detail>` line per case.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const upload = join(root, "ios", "MobileLiveCasterBroadcastUpload");
const hostDirectory = join(root, "ios", "MobileLiveCaster");
const harness = join(root, "scripts", "fixtures", "native-ios-layered-rig-pr5", "host-staging", "main.swift");
const nodeContractFixture = join(root, "src", "domain", "__fixtures__", "layered-rig-render-node-contract.json");
const packageFixture = join(root, "src", "domain", "__fixtures__", "layered-rig-package-contract.json");
const swiftSources = [
  join(upload, "BroadcastLayeredRigPackageContract.swift"),
  join(upload, "BroadcastLayeredRigPackageDigest.swift"),
  join(upload, "BroadcastLayeredRigSourcePayload.swift"),
  join(upload, "BroadcastLayeredRigPoseChannel.swift"),
  join(hostDirectory, "LiveCasterLayeredRigPackageStaging.swift"),
  join(hostDirectory, "LiveCasterLayeredRigBroadcastHandoff.swift")
];

const cases = [
  ["SW-S1", "stage: publishes a complete package under its content id"],
  ["SW-S2", "stage: is idempotent for the same content"],
  ["SW-S3", "stage: never exposes a partial package"],
  ["SW-S4", "stage: leaves nothing behind when publishing fails"],
  ["SW-S5", "stage: rejects invalid sources with the contract code"],
  ["SW-S6", "stage: detects a source that changes after validation"],
  ["SW-S7", "stage: refuses a symlinked destination root"],
  ["SW-S8", "stage: creates the packages root with owner-only permissions"],
  ["SW-S9", "stage: scavenges only its own leftovers"],
  ["SW-S10", "stage: prunes packages outside the retain set after publishing"],
  ["SW-S11", "stage: rejects a new package beyond the stored limit"],
  ["SW-S12", "stage: stops cleanly when cancelled"],
  ["SW-S13", "stage: replaces a corrupted directory that has the same id"],
  ["SW-S14", "stage: serializes concurrent imports of the same source"],
  ["SW-S15", "stage: rejects a source inside the packages root"],
  ["SW-S16", "discard: removes only a valid published package"],
  ["SW-H1", "split: passes graphs without layered-rig through byte-for-byte"],
  ["SW-H2", "split: passes malformed graphs through unchanged"],
  ["SW-H3", "split: removes layered-rig nodes while the feature is disabled"],
  ["SW-H4", "split: keeps only the package binding in the layered-rig payload"],
  ["SW-H5", "split: never persists a path-like packageDirectory"],
  ["SW-H6", "split: preserves the packageHash value verbatim"],
  ["SW-H7", "split: pose-only changes produce the same structural JSON"],
  ["SW-H8", "split: structural changes produce a different structural JSON"],
  ["SW-H9", "split: extracts the active pose with the shared selection rule"],
  ["SW-H10", "split: keeps non-rig nodes value-equal after canonicalization"],
  ["SW-H11", "split: is deterministic"],
  ["SW-H12", "decide: is pose-only only when all four conditions hold"],
  ["SW-H13", "publisher: writes sequence 1 for the first pose of a session"],
  ["SW-H14", "publisher: coalesces bursts and writes the latest pose once the interval elapses"],
  ["SW-H15", "publisher: does nothing without a session"],
  ["SW-H16", "publisher: ends a session with an immediate neutral pose"],
  ["SW-H17", "publisher: starts each session with a new id and sequence"],
  ["SW-H18", "publisher: output is accepted by the receiver"],
  ["SW-H19", "evidence: passes the sixteen keys through when fresh and valid"],
  ["SW-H20", "evidence: returns nothing for stale runtime state"],
  ["SW-H21", "evidence: replaces untrusted strings and numbers"]
];
const expectedIds = cases.map(([id]) => id);

// Runs on every OS so the file always registers at least one test.
describe("native iOS layered-rig host staging harness (static)", () => {
  it("ships a harness that reports every SPEC §7.6 case id", () => {
    expect(existsSync(harness)).toBe(true);
    const source = readFileSync(harness, "utf8");
    const reported = [...source.matchAll(/^report\("([A-Z]+-[A-Z]+\d+)"/gm)].map((match) => match[1]);
    for (const id of expectedIds) {
      expect(source, `harness must contain report("${id}"`).toContain(`report("${id}"`);
    }
    expect([...reported].sort()).toEqual([...expectedIds].sort());
    // SW-H9 consumes the shared selectionCases fixture rather than a private copy.
    expect(source).toContain("selectionCases");
    const placeholderMarkers = [["TO", "DO"], ["FIX", "ME"], [".sk", "ip("], [".on", "ly("], ['fatalError("unimple', "mented"]];
    for (const [head, tail] of placeholderMarkers) {
      expect(source.includes(head + tail), `placeholder marker ${head}${tail}`).toBe(false);
    }
  });
});

function run(command, args, options = {}) {
  return execFileSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options });
}

/** Builds the valid package the same way PR 1's `mkpkg` does and returns the expected content digest. */
function writeValidPackage(directory) {
  const fixture = JSON.parse(readFileSync(packageFixture, "utf8"));
  mkdirSync(directory, { recursive: true });
  const files = [{ name: "rig.json", bytes: Buffer.from(JSON.stringify(fixture.base.rig)) }];
  for (const id of fixture.layerIds) {
    const entry = fixture.base.entries.find((candidate) => candidate.name === `${id}.png`);
    files.push({ name: `${id}.png`, bytes: Buffer.from(entry.headHex, "hex") });
  }
  const hash = createHash("sha256");
  hash.update("mlc-layered-rig-package-v1\n", "utf8");
  for (const file of files) {
    writeFileSync(join(directory, file.name), file.bytes);
    const length = Buffer.alloc(8);
    length.writeBigUInt64BE(BigInt(file.bytes.length));
    hash.update(Buffer.concat([Buffer.from(file.name, "utf8"), Buffer.from([0]), length, file.bytes]));
  }
  return hash.digest("hex");
}

if (process.platform === "darwin") {
  describe("native iOS layered-rig host staging and handoff", () => {
    let scratch;
    const results = new Map();
    let reportedLines = [];
    let completed = false;

    beforeAll(() => {
      scratch = mkdtempSync(join(tmpdir(), "mlc-layered-rig-host-"));
      const validPackage = join(scratch, "valid-package");
      const expectedDigest = writeValidPackage(validPackage);
      const caseRoot = join(scratch, "cases");
      mkdirSync(caseRoot);
      const contextPath = join(scratch, "context.json");
      writeFileSync(contextPath, JSON.stringify({
        fixture: nodeContractFixture, scratch: caseRoot, validPackage, expectedDigest
      }));

      const options = { timeout: 120_000 };
      const sdk = run("xcrun", ["--sdk", "macosx", "--show-sdk-path"], options).trim();
      const executable = join(scratch, "host-staging-test");
      run("xcrun", [
        "--sdk", "macosx", "swiftc", "-sdk", sdk, "-module-cache-path", join(scratch, "modules"),
        ...swiftSources, harness, "-o", executable
      ], options);

      let output = "";
      try {
        output = run(executable, [contextPath], { timeout: 240_000 });
      } catch (error) {
        // A trapped harness still printed the cases it finished; keep them so the failure is attributable.
        output = String(error.stdout ?? "");
      }
      reportedLines = output.split("\n").filter((line) => /^(PASS|FAIL) /.test(line));
      for (const line of reportedLines) {
        const match = line.match(/^(PASS|FAIL) (\S+)(?: (.*))?$/);
        results.set(match[2], { status: match[1], detail: match[3] ?? "" });
      }
      completed = /^COMPLETE \d+$/m.test(output);
    }, 420_000);

    afterAll(() => {
      if (scratch) {
        rmSync(scratch, { recursive: true, force: true });
      }
    });

    it("reports exactly the expected case ids and finishes", () => {
      const ids = reportedLines.map((line) => line.split(" ")[1]);
      expect(new Set(ids).size, "an id was reported twice").toBe(ids.length);
      expect([...ids].sort()).toEqual([...expectedIds].sort());
      expect(completed, "harness did not print COMPLETE").toBe(true);
    });

    for (const [id, name] of cases) {
      it(name, () => {
        const result = results.get(id);
        expect(result, `${id} was not reported by the harness`).toBeDefined();
        expect(`${result.status} ${id} ${result.detail}`.trim()).toBe(`PASS ${id}`);
      });
    }
  });
}
