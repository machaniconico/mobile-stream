import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { portrait } from "../src/domain/singleImageLayeredRigFixture.ts";
import { validateLayeredRigPackage } from "../src/domain/layeredRigPackageContract.ts";
import { computeLayeredRigCanonicalDigest, LAYERED_RIG_PACKAGE_FILE_NAMES } from "./export-layered-rig-package.mjs";

const cli = fileURLToPath(new URL("./import-layered-rig-image.mjs", import.meta.url));
let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "image-rig-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(...args) {
  return spawnSync(process.execPath, [cli, ...args, "--json"], { cwd: dir, encoding: "utf8" });
}

function extract(zip, packageId) {
  let offset = 0;
  return LAYERED_RIG_PACKAGE_FILE_NAMES.map(name => {
    expect(zip.readUInt32LE(offset)).toBe(0x04034b50);
    expect(zip.readUInt16LE(offset + 8)).toBe(0);
    const length = zip.readUInt32LE(offset + 18);
    const end = offset + 30 + zip.readUInt16LE(offset + 26);
    expect(zip.toString("utf8", offset + 30, end)).toBe(`rig-${packageId}/${name}`);
    const start = end + zip.readUInt16LE(offset + 28);
    offset = start + length;
    return { name, bytes: zip.subarray(start, offset) };
  });
}

describe("offline illustration importer", () => {
  it("verifies without writes and publishes a canonical v1 ZIP with the same digest", () => {
    const { image, detectorAnalysis } = portrait();
    writeFileSync(join(dir, "portrait.png"), PNG.sync.write({ ...image, data: Buffer.from(image.data) }));
    writeFileSync(join(dir, "points.json"), JSON.stringify(detectorAnalysis));
    const args = ["portrait.png", "--landmarks", "points.json"];
    const before = readdirSync(dir);
    const check = run(...args, "--verify-only");
    expect(check.status, check.stderr).toBe(0);
    expect(readdirSync(dir)).toEqual(before);
    const report = JSON.parse(check.stdout);
    expect(report).toMatchObject({ ok: true, partCount: 20, verifyOnly: true, downfitAttempts: 0,
      fidelity: { medianRgbError: 0, p95RgbError: 0 } });
    const write = run(...args, "--output", "result.zip");
    expect(write.status, write.stderr).toBe(0);
    expect(write.stdout.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(write.stdout)).toEqual({ ...report, verifyOnly: false });
    const files = extract(readFileSync(join(dir, "result.zip")), report.packageId);
    expect(computeLayeredRigCanonicalDigest(files)).toBe(report.packageId);
    const entries = files.map(({ name, bytes }) => ({
      name, kind: "file", byteLength: bytes.length, head: bytes.subarray(0, 33)
    }));
    expect(validateLayeredRigPackage({ entries, rigJson: files[0].bytes })).toEqual({ ok: true });
  }, 30000);

  it("rejects --verify-only with --output before reading or writing files", () => {
    const result = run("portrait.png", "--verify-only", "--output", "result.zip");
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({ ok: false, error: expect.stringMatching(/--verify-only.*--output/) });
    expect(readdirSync(dir)).toEqual([]);
  });

  it("rejects oversized, corrupt, blank, symlink and non-file inputs before publication", () => {
    const blank = PNG.sync.write({ width: 128, height: 128, data: Buffer.alloc(128 * 128 * 4) });
    const oversized = Buffer.from(blank);
    oversized.writeUInt32BE(4097, 16);
    const dense = Buffer.from(blank);
    dense.writeUInt32BE(4096, 16);
    dense.writeUInt32BE(2049, 20);
    for (const [bytes, reason] of [[oversized, "E_ILLUSTRATION_DIMENSIONS"], [dense, "E_ILLUSTRATION_DIMENSIONS"],
      [blank, "E_ILLUSTRATION_EMPTY"], [blank.subarray(0, 42), "PNG"], [Buffer.alloc(16 * 1024 ** 2 + 1), "16 MiB"]]) {
      writeFileSync(join(dir, "bad.png"), bytes);
      const result = run("bad.png", "--output", "bad.zip");
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(reason);
    }
    symlinkSync("bad.png", join(dir, "link.png"));
    for (const file of [".", "link.png"]) expect(run(file, "--output", "bad.zip").status).toBe(1);
    expect(readdirSync(dir)).not.toContain("bad.zip");
  }, 30000);
});
