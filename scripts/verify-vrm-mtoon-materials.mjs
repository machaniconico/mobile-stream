import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

export const repoRoot = fileURLToPath(new URL("../", import.meta.url));
export const manifestPath = "materials/vrm_mtoon_manifest.json";
export const filamentVersion = "1.71.6";
export const materialAbiVersion = 71;
const variants = ["opaque", "masked", "fade"];
const backendDirectories = {
  opengl: "android/app/src/main/assets/materials",
  metal: "ios/MobileLiveCasterBroadcastUpload/Materials"
};
const shaderTags = { opengl: "MAT_GLSL", metal: "MAT_METL" };
export const backends = Object.keys(backendDirectories);
export const matcFlags = Object.fromEntries(backends.map((backend) => [backend, ["-p", "mobile", "-a", backend]]));
const sourcePaths = ["materials/vrm_mtoon.glsl", ...variants.map((variant) => `materials/vrm_mtoon_${variant}.mat`)];
export const outputs = backends.flatMap((backend) => variants.map((variant) => ({
  path: `${backendDirectories[backend]}/vrm_mtoon_${variant}.filamat`,
  variant,
  backend
})));

export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function sourceDigests(root) {
  return Object.fromEntries(sourcePaths.map((path) => [path, sha256(readMaterialFile(root, path))]));
}

export function verifyVrmMtoonMaterials({ root = repoRoot, selectedBackends = backends } = {}) {
  const manifest = JSON.parse(readMaterialFile(root, manifestPath).toString("utf8"));
  if (manifest?.filamentVersion !== filamentVersion || manifest.materialAbiVersion !== materialAbiVersion
      || !isDeepStrictEqual(manifest.matcFlags, matcFlags)) {
    throw new Error(`${manifestPath}: unexpected Filament version, material ABI, or compiler flags`);
  }

  const sources = sourceDigests(root);
  for (const [path, digest] of Object.entries(sources)) {
    if (manifest.sources?.[path] !== digest) {
      throw new Error(`${path}: source SHA-256 mismatch`);
    }
  }
  if (!isDeepStrictEqual(manifest.sources, sources)) {
    throw new Error(`${manifestPath}: unexpected source entries`);
  }

  if (!Array.isArray(manifest.outputs) || manifest.outputs.length !== outputs.length) {
    throw new Error(`${manifestPath}: expected exactly ${outputs.length} output entries`);
  }
  const records = new Map(manifest.outputs.map((record) => [record?.path, record]));
  for (const { path, variant, backend } of outputs) {
    const record = records.get(path);
    if (record?.variant !== variant || record.backend !== backend
        || !Number.isSafeInteger(record.sizeBytes) || record.sizeBytes <= 0
        || typeof record.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(record.sha256)) {
      throw new Error(`${manifestPath}: missing or invalid record for ${path}`);
    }
  }

  for (const backend of selectedBackends) {
    const directory = backendDirectories[backend];
    const expected = outputs.filter((output) => output.backend === backend);
    const expectedNames = new Set(expected.map((output) => basename(output.path)));
    assertMaterialPath(root, directory, "directory");
    for (const entry of readdirSync(join(root, directory), { recursive: true, withFileTypes: true })) {
      if (entry.name.toLowerCase().endsWith(".filamat")
          && (entry.parentPath !== join(root, directory) || !expectedNames.has(entry.name))) {
        throw new Error(`${directory}: unexpected .filamat file ${entry.name}`);
      }
    }
    for (const output of expected) {
      const bytes = readMaterialFile(root, output.path);
      validateMaterialPackage(bytes, output);
      const record = records.get(output.path);
      if (bytes.length !== record.sizeBytes || sha256(bytes) !== record.sha256) {
        throw new Error(`${output.path}: package byte length or SHA-256 mismatch`);
      }
    }
  }
  return manifest;
}

export function validateMaterialPackage(bytes, { path, variant, backend }) {
  const fail = (message) => {
    throw new Error(`${path}: ${message}`);
  };
  const chunks = new Map();
  let lastTag;
  let offset = 0;
  while (offset < bytes.length) {
    if (bytes.length - offset < 12) {
      fail("truncated chunk header or trailing bytes");
    }
    // Filament stores its eight-character integer tags in little-endian order.
    const tag = Buffer.from(bytes.subarray(offset, offset + 8)).reverse().toString("latin1");
    const size = bytes.readUInt32LE(offset + 8);
    const start = offset + 12;
    if (size > bytes.length - start) {
      fail(`truncated ${tag} chunk payload`);
    }
    if (chunks.has(tag)) {
      fail(`duplicate ${tag} chunk`);
    }
    chunks.set(tag, bytes.subarray(start, start + size));
    lastTag = tag;
    offset = start + size;
  }

  if (lastTag !== "MAT_CRC " || chunks.get(lastTag).length !== 4) {
    fail("missing final MAT_CRC chunk or trailing bytes");
  }
  if (!chunks.get("MAT_NAME")?.equals(Buffer.from(`vrm_mtoon_${variant}\0`))) {
    fail(`material name mismatch (expected vrm_mtoon_${variant})`);
  }
  const version = chunks.get("MAT_VERS");
  if (version?.length !== 4 || version.readUInt32LE() !== materialAbiVersion) {
    fail(`material ABI mismatch (expected ${materialAbiVersion})`);
  }
  // MAT_SMDL stores a bitmask. The mobile-only compiler output sets bit 1.
  const shaderModels = chunks.get("MAT_SMDL");
  if (shaderModels?.length !== 4 || shaderModels.readUInt32LE() !== 2) {
    fail("shader platform mismatch (expected mobile only)");
  }
  if (!chunks.get(shaderTags[backend])?.length || !chunks.get("DIC_TEXT")?.length
      || backends.some((other) => other !== backend && chunks.has(shaderTags[other]))
      || !chunks.get("MAT_CPRM")?.equals(Buffer.from(`${matcFlags[backend].join(" ")}\0`))) {
    fail(`shader backend mismatch (expected ${backend})`);
  }
}

function readMaterialFile(root, path) {
  assertMaterialPath(root, path, "file");
  return readFileSync(join(root, path));
}

function assertMaterialPath(root, path, kind) {
  const segments = path.split("/");
  let current = root;
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    const needsDirectory = index < segments.length - 1 || kind === "directory";
    if (!(needsDirectory ? stat?.isDirectory() : stat?.isFile())) {
      throw new Error(`${path}: expected a regular ${kind} (missing path or invalid entry at ${current})`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    verifyVrmMtoonMaterials();
    console.log(`VRM MToon materials passed offline verification (${outputs.length} packages).`);
  } catch (error) {
    console.error(`VRM MToon materials verification failed: ${error.message}`);
    process.exitCode = 1;
  }
}
