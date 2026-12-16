import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  manifestPath,
  outputs,
  repoRoot,
  verifyVrmMtoonMaterials
} from "./verify-vrm-mtoon-materials.mjs";

const glOpaque = outputs.find(({ backend, variant }) => backend === "opengl" && variant === "opaque").path;
const glMasked = outputs.find(({ backend, variant }) => backend === "opengl" && variant === "masked").path;
const metalOpaque = outputs.find(({ backend, variant }) => backend === "metal" && variant === "opaque").path;

describe("VRM MToon material verifier", () => {
  let root;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "verify-vrm-mtoon-test-"));
    const manifest = JSON.parse(readFileSync(join(repoRoot, manifestPath), "utf8"));
    for (const path of [manifestPath, ...Object.keys(manifest.sources), ...outputs.map(({ path }) => path)]) {
      const destination = join(root, path);
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(join(repoRoot, path), destination);
    }
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("accepts the checked-in sources and six compiler-generated packages", () => {
    expect(verifyVrmMtoonMaterials({ root }).outputs).toHaveLength(6);
  });

  it("forces opaque alpha in the OPAQUE material", () => {
    const source = readFileSync(join(root, "materials/vrm_mtoon_opaque.mat"), "utf8");
    expect(source).toMatch(/material\.baseColor\s*=\s*vec4\(\s*color\.rgb\s*,\s*1\.0\s*\)\s*;/);
  });

  it("rejects a truncated package", () => {
    const path = join(root, glOpaque);
    writeFileSync(path, readFileSync(path).subarray(0, -1));
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/truncated MAT_CRC/);
  });

  it("rejects trailing bytes", () => {
    const path = join(root, glOpaque);
    writeFileSync(path, Buffer.concat([readFileSync(path), Buffer.from([0])]));
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/trailing bytes/);
  });

  it("rejects swapped OpenGL and Metal packages of the same variant", () => {
    const gl = readFileSync(join(root, glOpaque));
    copyFileSync(join(root, metalOpaque), join(root, glOpaque));
    writeFileSync(join(root, metalOpaque), gl);
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/shader backend mismatch \(expected opengl\)/);
  });

  it("rejects a package with a different material name", () => {
    copyFileSync(join(root, glMasked), join(root, glOpaque));
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/material name mismatch/);
  });

  it("rejects a package with a different ABI version", () => {
    const path = join(root, glOpaque);
    const bytes = readFileSync(path);
    expect(bytes.subarray(0, 8).toString()).toBe("SREV_TAM");
    bytes.writeUInt32LE(70, 12);
    writeFileSync(path, bytes);
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/material ABI mismatch/);
  });

  it("rejects corruption even when package framing is intact", () => {
    const path = join(root, glOpaque);
    const bytes = readFileSync(path);
    bytes[bytes.length - 1] ^= 1;
    writeFileSync(path, bytes);
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/package byte length or SHA-256 mismatch/);
  });

  it("rejects stale shared GLSL source hashes", () => {
    const path = join(root, "materials/vrm_mtoon.glsl");
    writeFileSync(path, readFileSync(path, "utf8") + "\n");
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/vrm_mtoon\.glsl: source SHA-256 mismatch/);
  });

  it("rejects a missing package", () => {
    rmSync(join(root, metalOpaque));
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/vrm_mtoon_opaque\.filamat: expected a regular file/);
  });

  it("rejects an unexpected package", () => {
    const path = join(root, glOpaque);
    copyFileSync(path, join(dirname(path), "unexpected.filamat"));
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/unexpected \.filamat file unexpected\.filamat/);
  });
});
