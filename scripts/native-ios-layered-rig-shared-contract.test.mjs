// PR 5 acceptance tests — SPEC §7.5: shared iOS layered-rig contract (digest, source payload, selection, pose channel).
//
// The Swift harness (scripts/fixtures/native-ios-layered-rig-pr5/shared-contract/main.swift) is compiled together with
// the four shared Swift files by a real swiftc (darwin only), run once, and prints one `PASS <id>` / `FAIL <id> <detail>`
// line per case. Every id below gets its own `it`, and the emitted id set must equal the expected id set exactly.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const upload = join(root, "ios", "MobileLiveCasterBroadcastUpload");
const harnessPath = join(root, "scripts", "fixtures", "native-ios-layered-rig-pr5", "shared-contract", "main.swift");
const sharedFixturePath = join(root, "src", "domain", "__fixtures__", "layered-rig-render-node-contract.json");
const packageFixturePath = join(root, "src", "domain", "__fixtures__", "layered-rig-package-contract.json");
const swiftSources = ["PackageContract", "PackageDigest", "SourcePayload", "PoseChannel"]
  .map((part) => join(upload, `BroadcastLayeredRig${part}.swift`));

const sharedFixture = JSON.parse(readFileSync(sharedFixturePath, "utf8"));
const packageFixture = JSON.parse(readFileSync(packageFixturePath, "utf8"));

const fixedCases = [
  ["SW-D1", "digest: matches the Node reference for the valid package"],
  ["SW-D2", "digest: changes when one byte of rig.json changes"],
  ["SW-D3", "digest: binds contents to file names"],
  ["SW-D4", "digest: length framing separates adjacent files"],
  ["SW-D5", "digest: rejects a wrong order or a missing file"],
  ["SW-D6", "digest: directory adapter equals the in-memory digest"],
  ["SW-D7", "digest: directory adapter returns the contract code for an invalid package"],
  ["SW-D8", "digest: package id is rig- plus the digest and satisfies the id pattern"],
  ["SW-P0", "payload: constants match the shared fixture"],
  ["SW-P90", "payload: non-finite doubles are invalid pose fields"],
  ["SW-P91", "payload: package id check is ASCII-only"],
  ["SW-P92", "payload: reference policy resolves only simple names under the root"],
  ["SW-C1", "pose: sample round-trips through the plist dictionary"],
  ["SW-C2", "pose: accepts increasing sequences"],
  ["SW-C3", "pose: a repeated sequence changes nothing"],
  ["SW-C4", "pose: discards an older sequence once"],
  ["SW-C5", "pose: rejects another handoff"],
  ["SW-C6", "pose: adopts a newer session and restarts the sequence"],
  ["SW-C7", "pose: rejects an older session"],
  ["SW-C8", "pose: rejects malformed samples"],
  ["SW-C9", "pose: missing sample is not a rejection"],
  ["SW-C10", "pose: uses the fallback before any sample and for another source"],
  ["SW-C11", "pose: holds the pose until the stale threshold"],
  ["SW-C12", "pose: ramps linearly to neutral after the stale threshold"],
  ["SW-C13", "pose: resumes tracking when a newer sequence arrives after staleness"],
  ["SW-C14", "pose: invalid numbers in a sample count as invalid fields"],
  ["SW-C15", "pose: channel key is stable"]
];

const payloadCaseIds = sharedFixture.payloadCases.map((entry) => entry.id);
const selectionCaseIds = sharedFixture.selectionCases.map((entry) => entry.id);

const isSimpleId = (name) => /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name);
const allCases = [
  ...fixedCases.slice(0, 8),
  fixedCases[8],
  ...payloadCaseIds.map((id) => [`SW-P:${id}`, `payload fixture: ${id}`]),
  ...fixedCases.slice(9, 12),
  ...selectionCaseIds.map((id) => [`SW-N:${id}`, `selection fixture: ${id}`]),
  ...fixedCases.slice(12)
];
const expectedIds = allCases.map(([id]) => id);

// SPEC §3.2: SHA-256( domainTag ‖ for each file: UTF8(name) ‖ 0x00 ‖ UInt64BE(byteLength) ‖ bytes ),
// files = rig.json followed by <layerId>.png in contract order. Computed here independently of Swift.
function referenceDigest(directory) {
  const hash = createHash("sha256");
  hash.update(Buffer.from("mlc-layered-rig-package-v1\n", "ascii"));
  for (const name of ["rig.json", ...packageFixture.layerIds.map((id) => `${id}.png`)]) {
    const bytes = readFileSync(join(directory, name));
    const length = Buffer.alloc(8);
    length.writeBigUInt64BE(BigInt(bytes.length));
    hash.update(Buffer.from(name, "utf8"));
    hash.update(Buffer.from([0]));
    hash.update(length);
    hash.update(bytes);
  }
  return hash.digest("hex");
}

// Same construction as the PR 1 `mkpkg`: rig.json from the fixture base, PNGs are the 33-byte IHDR heads.
function writeValidPackage(directory) {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "rig.json"), JSON.stringify(packageFixture.base.rig));
  for (const entry of packageFixture.base.entries) {
    if (entry.name !== "rig.json") {
      writeFileSync(join(directory, entry.name), Buffer.from(entry.headHex, "hex"));
    }
  }
}

describe("native iOS layered-rig shared contract: inputs", () => {
  it("ships a harness that emits every expected id and iterates the shared fixture cases", () => {
    expect(sharedFixture.fixtureVersion).toBe(1);
    expect(existsSync(harnessPath)).toBe(true);
    const source = readFileSync(harnessPath, "utf8");
    const fixedIds = fixedCases.map(([id]) => id);
    expect(fixedIds).toHaveLength(27);
    for (const id of fixedIds) {
      expect(source, `harness must report ${id}`).toContain(`report("${id}")`);
    }
    // Fixture-driven ids come from loops over the shared fixture, never from a hard-coded list.
    expect(source).toContain('"payloadCases"');
    expect(source).toContain('report("SW-P:\\(id)")');
    expect(source).toContain('"selectionCases"');
    expect(source).toContain('report("SW-N:\\(id)")');
    expect(payloadCaseIds.length).toBeGreaterThanOrEqual(35);
    expect(selectionCaseIds.length).toBeGreaterThanOrEqual(9);
    expect(new Set(expectedIds).size).toBe(expectedIds.length);
    for (const id of [...payloadCaseIds, ...selectionCaseIds]) {
      expect(isSimpleId(id)).toBe(true);
    }
  });

  it("derives the expected payload and selection case ids from the fixture", () => {
    for (const id of [
      "ok-minimal", "ok-full", "ok-hash-absent", "ok-id-96-chars", "ok-integer-pose",
      "dir-missing", "dir-empty", "dir-number", "dir-absolute-path", "dir-file-url", "dir-dotdot", "dir-nested",
      "dir-trailing-slash", "dir-leading-space", "dir-97-chars", "dir-dot-leading", "dir-nul",
      "hash-explicit-null", "hash-uppercase", "hash-63", "hash-65", "hash-non-hex", "hash-number",
      "pose-clamp-high", "pose-clamp-low", "pose-1e300", "pose-string-number", "pose-bool", "pose-null",
      "blink-common", "blink-left-only", "blink-right-no-common", "blink-left-invalid", "blink-common-invalid",
      "alias-keys-ignored"
    ]) {
      expect(payloadCaseIds, `payload case ${id}`).toContain(id);
    }
    for (const id of [
      "sel-none", "sel-single-overlay", "sel-underlay", "sel-no-screen", "sel-two", "sel-order-tie",
      "sel-order-missing", "sel-two-screens", "sel-rig-between-screens"
    ]) {
      expect(selectionCaseIds, `selection case ${id}`).toContain(id);
    }
  });
});

if (process.platform === "darwin") {
  describe("native iOS layered-rig shared contract (Swift)", () => {
    let scratch;
    let run;
    const outcomes = new Map();
    const emittedIds = [];

    beforeAll(() => {
      scratch = mkdtempSync(join(tmpdir(), "mlc-layered-rig-shared-"));
      const packageDirectory = join(scratch, "package");
      writeValidPackage(packageDirectory);
      const workDirectory = join(scratch, "work");
      mkdirSync(workDirectory);
      const contextPath = join(scratch, "context.json");
      writeFileSync(contextPath, JSON.stringify({
        fixture: sharedFixturePath,
        scratch: workDirectory,
        package: packageDirectory,
        expectedDigest: referenceDigest(packageDirectory)
      }));

      const options = { encoding: "utf8", timeout: 120_000, maxBuffer: 16 * 1024 * 1024 };
      const sdk = spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], options);
      expect(sdk.status, `xcrun --show-sdk-path failed: ${sdk.stderr}`).toBe(0);
      const executable = join(scratch, "shared-contract-test");
      const compile = spawnSync("xcrun", [
        "--sdk", "macosx", "swiftc", "-sdk", sdk.stdout.trim(), "-module-cache-path", join(scratch, "modules"),
        ...swiftSources, harnessPath, "-o", executable
      ], options);
      expect(compile.status, `swiftc failed:\n${compile.stdout}\n${compile.stderr}`).toBe(0);

      run = spawnSync(executable, [contextPath], { ...options, timeout: 120_000 });
      for (const line of (run.stdout ?? "").split("\n")) {
        const match = /^(PASS|FAIL) (\S+)(?: (.*))?$/.exec(line);
        if (match) {
          emittedIds.push(match[2]);
          outcomes.set(match[2], { verdict: match[1], detail: match[3] ?? "" });
        }
      }
    }, 300_000);

    afterAll(() => {
      if (scratch) {
        rmSync(scratch, { recursive: true, force: true });
      }
    });

    function expectPass(id) {
      const outcome = outcomes.get(id);
      expect(outcome, `harness did not report ${id}\n${run?.stderr ?? ""}`).toBeDefined();
      expect(`${outcome.verdict} ${id} ${outcome.detail}`.trim()).toBe(`PASS ${id}`);
    }

    it("runs the harness to completion", () => {
      expect(run.error).toBeUndefined();
      expect(run.signal, `harness was killed by ${run.signal}\n${run.stderr}`).toBeNull();
      expect(run.status, `harness exited with ${run.status}\n${run.stderr}`).toBe(0);
    });

    it("reports exactly the expected ids, each once", () => {
      expect([...emittedIds].sort()).toEqual([...expectedIds].sort());
    });

    for (const [id, name] of allCases) {
      it(name, () => expectPass(id));
    }
  });
}
