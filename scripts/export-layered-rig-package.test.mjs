import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync,
  renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { validateLayeredRigPackage } from "../src/domain/layeredRigPackageContract.ts";
import fixture from "../src/domain/__fixtures__/layered-rig-package-contract.json";
import {
  computeLayeredRigCanonicalDigest, exportLayeredRigPackage, LAYERED_RIG_PACKAGE_FILE_NAMES
} from "./export-layered-rig-package.mjs";

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal();
  return { ...fs, renameSync: vi.fn(fs.renameSync) };
});

const scriptPath = fileURLToPath(new URL("./export-layered-rig-package.mjs", import.meta.url));
const names = ["rig.json", ...fixture.layerIds.map((id) => id + ".png")];

function makePngHeader(width, height) {
  const bytes = Buffer.alloc(33);
  Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(bytes);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

describe("layered-rig canonical digest", () => {
  it.each([
    ["G1", "10f4d8f93c42c4f2c964e74997851094c587f2ae49bf851f2f6e45222c67fcf2", () => Buffer.alloc(0)],
    ["G2", "d98a895b173615f5302b15948751e92aa8fb59c48ce5987ae9f184bf02b9919c",
      (i) => Buffer.from(i === 0 ? "{}" : fixture.layerIds[i - 1])],
    ["G3", "71cf7dbb38fcf0e5fdad44e4acad4aea4a544d42a7c92ad57606860cff84d9a2",
      (i) => i === 0 ? Buffer.from("{}") : Buffer.alloc(i * 1000, i - 1)]
  ])("matches PR 6 golden %s", (_id, expected, getBytes) => {
    expect(LAYERED_RIG_PACKAGE_FILE_NAMES).toEqual(names);
    const files = names.map((name, index) => ({ name, bytes: getBytes(index) }));
    expect(computeLayeredRigCanonicalDigest(files)).toBe(expected);
  });

  it("rejects an incomplete, reordered or renamed file list", () => {
    const files = names.map((name) => ({ name, bytes: new Uint8Array() }));
    expect(() => computeLayeredRigCanonicalDigest(files.slice(1))).toThrow("E_FS_UNEXPECTED_ENTRY");
    expect(() => computeLayeredRigCanonicalDigest([...files].reverse())).toThrow("E_FS_UNEXPECTED_ENTRY");
    files[7].name = "other.png";
    expect(() => computeLayeredRigCanonicalDigest(files)).toThrow("E_FS_UNEXPECTED_ENTRY");
  });
});

describe("layered-rig package export", () => {
  let scratch, inputDir, outputDir, manifestPath;

  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), "layered-rig-export-test-"));
    inputDir = join(scratch, "input");
    outputDir = join(scratch, "output");
    manifestPath = join(inputDir, "rig.json");
    mkdirSync(inputDir);
    writeFileSync(manifestPath, JSON.stringify(fixture.base.rig, null, 2) + "\n");
    for (const { texture, rect } of fixture.base.rig.layers) {
      writeFileSync(join(inputDir, texture), makePngHeader(rect.width, rect.height));
    }
  });

  afterEach(() => {
    vi.mocked(renameSync).mockReset();
    rmSync(scratch, { recursive: true, force: true });
  });

  it("adds schemaVersion to rig-proto, writes a valid v1 package and reproduces its ID", () => {
    const { schemaVersion: omitted, ...proto } = fixture.base.rig;
    expect(omitted).toBe(1);
    writeFileSync(manifestPath, JSON.stringify(proto, null, 2) + "\n");
    const exported = exportLayeredRigPackage({ inputDir, outputDir });
    const exportedFiles = readdirSync(outputDir).sort();
    expect(exportedFiles).toEqual([...names].sort());
    const files = exportedFiles.map((name) => ({ name, bytes: readFileSync(join(outputDir, name)) }));
    const entries = files.map(({ name, bytes }) => ({
      name, kind: "file", byteLength: bytes.length, head: bytes.subarray(0, 33)
    }));
    const rigJson = files.find(({ name }) => name === "rig.json").bytes;
    const totalPngBytes = 20 * 33;
    expect(validateLayeredRigPackage({ entries, rigJson })).toEqual({ ok: true });
    expect(Object.keys(JSON.parse(rigJson))[0]).toBe("schemaVersion");
    expect(JSON.parse(readFileSync(manifestPath)).schemaVersion).toBeUndefined();
    expect(exported).toMatchObject({
      addedSchemaVersion: true, fileCount: 21, rigJsonBytes: rigJson.length,
      totalPngBytes, totalBytes: rigJson.length + totalPngBytes
    });
    expect(exported.packageId).toBe("rig-" + exported.packageHash);
    expect(exportLayeredRigPackage({ inputDir: outputDir, verifyOnly: true })).toEqual({
      packageId: exported.packageId, packageHash: exported.packageHash, addedSchemaVersion: false,
      fileCount: 21, rigJsonBytes: rigJson.length, totalPngBytes, totalBytes: rigJson.length + totalPngBytes
    });
  });

  it("preserves existing v1 manifest and texture bytes", () => {
    const result = exportLayeredRigPackage({ inputDir, outputDir });
    expect(result.addedSchemaVersion).toBe(false);
    for (const name of names) {
      expect(readFileSync(join(outputDir, name))).toEqual(readFileSync(join(inputDir, name)));
    }
  });

  it.each([
    ["E_SCHEMA_VERSION", (dir) => writeFileSync(join(dir, "rig.json"), JSON.stringify({ ...fixture.base.rig, schemaVersion: 2 }))],
    ["E_SCHEMA_UNKNOWN_KEY", (dir) => writeFileSync(join(dir, "rig.json"), JSON.stringify({ ...fixture.base.rig, extra: true }))],
    ["E_JSON_DUPLICATE_KEY", (dir) => writeFileSync(join(dir, "rig.json"), '{"width":768,"wid\\u0074h":768}')],
    ["E_JSON_ENCODING", (dir) => writeFileSync(join(dir, "rig.json"), "\uFEFF{}")],
    ["E_JSON_TOO_LARGE", (dir) => writeFileSync(join(dir, "rig.json"), Buffer.alloc(262145))],
    ["E_FS_MISSING_RIG_JSON", (dir) => unlinkSync(join(dir, "rig.json"))],
    ["E_FS_MISSING_TEXTURE", (dir) => unlinkSync(join(dir, "face.png"))],
    ["E_FS_UNEXPECTED_ENTRY", (dir) => writeFileSync(join(dir, "extra.txt"), "")],
    ["E_FS_SYMLINK", (dir) => {
      unlinkSync(join(dir, "face.png"));
      symlinkSync("nose.png", join(dir, "face.png"));
    }],
    ["E_FS_NOT_REGULAR", (dir) => mkdirSync(join(dir, "extras"))],
    ["E_PNG_HEADER", (dir) => writeFileSync(join(dir, "face.png"), Buffer.alloc(24))],
    ["E_PNG_IHDR_MISMATCH", (dir) => writeFileSync(join(dir, "face.png"), makePngHeader(1, 1))],
    ["E_PNG_TOO_LARGE", (dir) => writeFileSync(join(dir, "face.png"), Buffer.alloc(524289))],
    ["E_PNG_TOTAL_TOO_LARGE", (dir) => {
      for (const name of names.slice(1, 5)) writeFileSync(join(dir, name), Buffer.alloc(524288));
    }]
  ])("rejects invalid input with %s and leaves no output or staging directory", (code, change) => {
    change(inputDir);
    expect(() => exportLayeredRigPackage({ inputDir, outputDir })).toThrow(code);
    expect(readdirSync(scratch)).toEqual(["input"]);
  });

  it("checks the JSON size after adding schemaVersion", () => {
    const { schemaVersion: _omitted, ...proto } = fixture.base.rig;
    const json = JSON.stringify(proto);
    writeFileSync(manifestPath, json.padEnd(262144));
    expect(() => exportLayeredRigPackage({ inputDir, outputDir })).toThrow("E_JSON_TOO_LARGE");
    expect(readdirSync(scratch)).toEqual(["input"]);
  });

  it("rejects a symlink as the input root", () => {
    const link = join(scratch, "link");
    symlinkSync(inputDir, link, "dir");
    expect(() => exportLayeredRigPackage({ inputDir: link, outputDir })).toThrow("E_FS_ROOT_INVALID");
    expect(existsSync(outputDir)).toBe(false);
  });

  it("requires force to replace an exported package and cleans up the old copy", () => {
    const original = exportLayeredRigPackage({ inputDir, outputDir });
    const previousManifest = readFileSync(join(outputDir, "rig.json"));
    writeFileSync(manifestPath, previousManifest.toString("utf8") + "\n");
    expect(() => exportLayeredRigPackage({ inputDir, outputDir })).toThrow("E_FS_OUTPUT_EXISTS");
    expect(readFileSync(join(outputDir, "rig.json"))).toEqual(previousManifest);
    const updated = exportLayeredRigPackage({ inputDir, outputDir, force: true });
    expect(updated.packageHash).not.toBe(original.packageHash);
    expect(readFileSync(join(outputDir, "rig.json"))).toEqual(readFileSync(manifestPath));
    expect(readdirSync(outputDir).sort()).toEqual([...names].sort());
    expect(readdirSync(scratch).sort()).toEqual(["input", "output"]);
  });

  it("allows force to replace an empty output directory", () => {
    mkdirSync(outputDir);
    exportLayeredRigPackage({ inputDir, outputDir, force: true });
    expect(readdirSync(outputDir).sort()).toEqual([...names].sort());
    expect(readdirSync(scratch).sort()).toEqual(["input", "output"]);
  });

  it.each(["notes.txt", ".git/HEAD", "rig.json/child"])(
    "rejects an output containing %s without changing it",
    (name) => {
      mkdirSync(outputDir);
      const [entry, child] = name.split("/");
      if (child) mkdirSync(join(outputDir, entry));
      const existing = join(outputDir, name);
      writeFileSync(existing, "original");
      expect(() => exportLayeredRigPackage({ inputDir, outputDir, force: true })).toThrow("E_FS_OUTPUT_NOT_PACKAGE");
      expect(readFileSync(existing, "utf8")).toBe("original");
      expect(readdirSync(outputDir)).toEqual([entry]);
      expect(readdirSync(scratch).sort()).toEqual(["input", "output"]);
    }
  );

  it("rejects a regular file as the output without changing it", () => {
    writeFileSync(outputDir, "original");
    expect(() => exportLayeredRigPackage({ inputDir, outputDir, force: true })).toThrow("E_FS_OUTPUT_NOT_PACKAGE");
    expect(lstatSync(outputDir).isFile()).toBe(true);
    expect(readFileSync(outputDir, "utf8")).toBe("original");
    expect(readdirSync(scratch).sort()).toEqual(["input", "output"]);
  });

  it("rejects an output symlink even when it points to a package directory", () => {
    const target = join(scratch, "target");
    exportLayeredRigPackage({ inputDir, outputDir: target });
    const previousManifest = readFileSync(join(target, "rig.json"));
    symlinkSync(target, outputDir, "dir");
    expect(() => exportLayeredRigPackage({ inputDir, outputDir, force: true })).toThrow("E_FS_OUTPUT_NOT_PACKAGE");
    expect(readlinkSync(outputDir)).toBe(target);
    expect(readFileSync(join(target, "rig.json"))).toEqual(previousManifest);
    expect(readdirSync(target).sort()).toEqual([...names].sort());
    expect(readdirSync(scratch).sort()).toEqual(["input", "output", "target"]);
  });

  it("rejects a symlink with an allowed package filename without changing it", () => {
    mkdirSync(outputDir);
    const entry = join(outputDir, "rig.json");
    const previousManifest = readFileSync(manifestPath);
    symlinkSync(manifestPath, entry, "file");
    expect(() => exportLayeredRigPackage({ inputDir, outputDir, force: true })).toThrow("E_FS_OUTPUT_NOT_PACKAGE");
    expect(readlinkSync(entry)).toBe(manifestPath);
    expect(readFileSync(manifestPath)).toEqual(previousManifest);
    expect(readdirSync(outputDir)).toEqual(["rig.json"]);
    expect(readdirSync(scratch).sort()).toEqual(["input", "output"]);
  });

  it("restores the original output after a placement failure", () => {
    mkdirSync(outputDir);
    const previousManifest = join(outputDir, "rig.json");
    writeFileSync(previousManifest, "original");
    const rename = vi.mocked(renameSync);
    const actualRename = rename.getMockImplementation();
    rename.mockImplementationOnce(actualRename)
      .mockImplementationOnce(() => { throw new Error("simulated placement failure"); });
    expect(() => exportLayeredRigPackage({ inputDir, outputDir, force: true })).toThrow("simulated placement failure");
    expect(readFileSync(previousManifest, "utf8")).toBe("original");
    expect(readdirSync(scratch).sort()).toEqual(["input", "output"]);
  });

  it("rejects identical or nested output even when addressed through a parent symlink", () => {
    const alias = join(scratch, "alias");
    symlinkSync(scratch, alias, "dir");
    for (const unsafe of [inputDir, join(alias, "input"), join(inputDir, "nested", "output"), scratch]) {
      expect(() => exportLayeredRigPackage({ inputDir, outputDir: unsafe, force: true })).toThrow("E_FS_OUTPUT_OVERLAP");
    }
    const differentCase = join(scratch, "INPUT");
    if (existsSync(differentCase)) {
      expect(() => exportLayeredRigPackage({ inputDir, outputDir: differentCase, force: true })).toThrow("E_FS_OUTPUT_OVERLAP");
    }
    expect(readdirSync(inputDir).sort()).toEqual([...names].sort());
  });

  it("returns one-line JSON for verify-only and real CLI exports", () => {
    const cliOutput = join(outputDir, "package");
    const args = [scriptPath, "--input", inputDir, "--output", cliOutput, "--json"];
    const verified = execFileSync(process.execPath, [...args, "--verify-only"], { encoding: "utf8" });
    expect(verified.trim().split("\n")).toHaveLength(1);
    expect(existsSync(outputDir)).toBe(false);
    const exported = execFileSync(process.execPath, args, { encoding: "utf8" });
    expect(exported.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(exported)).toEqual({ ...JSON.parse(verified), outputDir: expect.any(String) });
    expect(readdirSync(cliOutput).sort()).toEqual([...names].sort());
  });

  it("prints help and reports invalid CLI usage on stderr with exit 1", () => {
    expect(execFileSync(process.execPath, [scriptPath, "--help"], { encoding: "utf8" })).toContain("Usage:");
    const bad = spawnSync(process.execPath, [scriptPath, "--input", "--json"], { encoding: "utf8" });
    expect(bad.status).toBe(1);
    expect(bad.stdout).toBe("");
    expect(bad.stderr).toContain("E_ARGS");
  });
});
