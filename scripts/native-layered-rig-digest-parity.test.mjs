// PR 6 acceptance tests, SPEC section 8.11 (X-1, X-2): the layered-rig package digest must agree across Swift and Kotlin.
//
// Run with either runner:
//   npm test -- scripts/native-layered-rig-digest-parity.test.mjs
//   node --test scripts/native-layered-rig-digest-parity.test.mjs
//
// X-1 compiles the Swift digest with a real swiftc (macOS only) and compares it with the golden values of SPEC section 3.1.
// The golden values are recomputed here with node:crypto, independently of Swift and Kotlin.
// X-2 is a static check that runs on every OS.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const isVitest = Boolean(process.env.VITEST);
const runner = isVitest ? await import("vitest") : await import("node:test");
const { describe, it } = runner;
const afterAll = runner.afterAll ?? runner.after;
const beforeAll = (fn, timeoutMs) => (isVitest ? runner.beforeAll(fn, timeoutMs) : runner.before(fn, { timeout: timeoutMs }));

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const swiftDigestPath = join(root, "ios", "MobileLiveCasterBroadcastUpload", "BroadcastLayeredRigPackageDigest.swift");
const swiftContractPath = join(root, "ios", "MobileLiveCasterBroadcastUpload", "BroadcastLayeredRigPackageContract.swift");
const kotlinDigestPath = join(root, "android", "app", "src", "main", "java", "com", "mobilelivecaster", "streaming", "LayeredRigPackageDigest.kt");
const harnessPath = join(root, "scripts", "fixtures", "native-layered-rig-pr6", "digest-parity", "main.swift");
const packageFixture = JSON.parse(readFileSync(join(root, "src", "domain", "__fixtures__", "layered-rig-package-contract.json"), "utf8"));

// SPEC section 3.1 golden values.
const GOLDEN = {
  G1: "10f4d8f93c42c4f2c964e74997851094c587f2ae49bf851f2f6e45222c67fcf2",
  G2: "d98a895b173615f5302b15948751e92aa8fb59c48ce5987ae9f184bf02b9919c",
  G3: "71cf7dbb38fcf0e5fdad44e4acad4aea4a544d42a7c92ad57606860cff84d9a2"
};

const layerIds = packageFixture.layerIds;
const fileNames = ["rig.json", ...layerIds.map((id) => `${id}.png`)];

// SHA-256( domainTag || for each file: UTF8(name) || 0x00 || UInt64BE(byteLength) || bytes )
function referenceDigest(files) {
  const hash = createHash("sha256");
  hash.update(Buffer.from("mlc-layered-rig-package-v1\n", "ascii"));
  for (const [name, bytes] of files) {
    const length = Buffer.alloc(8);
    length.writeBigUInt64BE(BigInt(bytes.length));
    hash.update(Buffer.from(name, "utf8"));
    hash.update(Buffer.from([0]));
    hash.update(length);
    hash.update(bytes);
  }
  return hash.digest("hex");
}

const goldenInputs = {
  G1: () => fileNames.map((name) => [name, Buffer.alloc(0)]),
  G2: () => fileNames.map((name, index) => [name, index === 0 ? Buffer.from("{}", "ascii") : Buffer.from(layerIds[index - 1], "ascii")]),
  G3: () =>
    fileNames.map((name, index) => [name, index === 0 ? Buffer.from("{}", "ascii") : Buffer.alloc(index * 1000, index - 1)])
};

describe("native layered-rig digest parity", () => {
  it("keeps the golden values consistent with an independent node:crypto computation", () => {
    assert.equal(fileNames.length, 21);
    for (const id of Object.keys(GOLDEN)) {
      assert.equal(referenceDigest(goldenInputs[id]()), GOLDEN[id], `golden ${id}`);
    }
  });

  it("kotlin and swift declare the same domain tag and prefix", () => {
    assert.ok(existsSync(swiftDigestPath), `missing Swift digest: ${swiftDigestPath}`);
    assert.ok(existsSync(kotlinDigestPath), `missing Kotlin digest: ${kotlinDigestPath}`);
    const swift = readFileSync(swiftDigestPath, "utf8");
    const kotlin = readFileSync(kotlinDigestPath, "utf8");

    for (const [label, source] of [["Swift", swift], ["Kotlin", kotlin]]) {
      assert.ok(source.includes('"mlc-layered-rig-package-v1\\n"'), `${label} must declare the domain tag literal`);
      assert.ok(source.includes('"rig-"'), `${label} must declare the package id prefix literal`);
    }
  });

  if (process.platform === "darwin") {
    describe("swift digest (macOS)", () => {
      let scratch;
      let run;
      const digests = new Map();
      const constants = new Map();
      const packageIds = new Map();

      beforeAll(() => {
        assert.ok(existsSync(harnessPath), `missing harness: ${harnessPath}`);
        scratch = mkdtempSync(join(tmpdir(), "mlc-layered-rig-digest-parity-"));
        const options = { encoding: "utf8", timeout: 240_000, maxBuffer: 16 * 1024 * 1024 };
        const sdk = spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], options);
        assert.equal(sdk.status, 0, `xcrun --show-sdk-path failed: ${sdk.stderr}`);
        const executable = join(scratch, "digest-parity");
        const compile = spawnSync(
          "xcrun",
          [
            "--sdk", "macosx", "swiftc", "-sdk", sdk.stdout.trim(), "-module-cache-path", join(scratch, "modules"),
            swiftContractPath, swiftDigestPath, harnessPath, "-o", executable
          ],
          options
        );
        assert.equal(compile.status, 0, `swiftc failed:\n${compile.stdout}\n${compile.stderr}`);

        run = spawnSync(executable, [], { ...options, timeout: 120_000 });
        for (const line of (run.stdout ?? "").split("\n")) {
          const [tag, key, value] = line.split("\t");
          if (tag === "DIGEST") digests.set(key, value);
          if (tag === "CONSTANT") constants.set(key, value);
          if (tag === "PACKAGEID") packageIds.set(key, value);
        }
      }, 300_000);

      afterAll(() => {
        if (scratch) {
          rmSync(scratch, { recursive: true, force: true });
        }
      });

      it("swift digest matches the golden vectors", () => {
        assert.equal(run.error, undefined, `harness failed to start: ${run.error}`);
        assert.equal(run.signal, null, `harness was killed by ${run.signal}\n${run.stderr}`);
        assert.equal(run.status, 0, `harness exited with ${run.status}\n${run.stderr}`);
        assert.equal(constants.get("fileCount"), "21");
        assert.equal(constants.get("domainTag"), "27");
        assert.equal(constants.get("packageIDPrefix"), "rig-");
        for (const id of Object.keys(GOLDEN)) {
          assert.equal(digests.get(id), GOLDEN[id], `Swift digest for ${id}`);
        }
        assert.equal(packageIds.get("G1"), `rig-${GOLDEN.G1}`);
      });
    });
  }
});
