import { createHash } from "node:crypto";
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync,
  readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, writeFileSync
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

// The shared validator uses TypeScript parameter properties, so plain type stripping
// cannot load it on the project's minimum Node version.
const contractSource = readFileSync(new URL("../src/domain/layeredRigPackageContract.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(contractSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
});
const { LAYERED_RIG_LAYER_IDS, validateLayeredRigPackage } =
  await import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));

export const LAYERED_RIG_CANONICAL_DOMAIN_TAG = "mlc-layered-rig-package-v1\n";
export const LAYERED_RIG_PACKAGE_FILE_NAMES = Object.freeze([
  "rig.json", ...LAYERED_RIG_LAYER_IDS.map((id) => id + ".png")
]);

const packageNames = new Set(LAYERED_RIG_PACKAGE_FILE_NAMES);
const rigName = LAYERED_RIG_PACKAGE_FILE_NAMES[0];
const maxJsonBytes = 262144;
const maxPngBytes = 524288;
const maxTotalPngBytes = 2097152;

function fail(code, message) {
  throw Object.assign(new Error(`${code}: ${message}`), { code });
}

export function computeLayeredRigCanonicalDigest(files) {
  if (files.length !== LAYERED_RIG_PACKAGE_FILE_NAMES.length) {
    fail("E_FS_UNEXPECTED_ENTRY", "The canonical digest requires exactly 21 files.");
  }
  const hash = createHash("sha256").update(LAYERED_RIG_CANONICAL_DOMAIN_TAG);
  const length = Buffer.alloc(8);
  for (const [index, file] of files.entries()) {
    const name = LAYERED_RIG_PACKAGE_FILE_NAMES[index];
    if (file?.name !== name) fail("E_FS_UNEXPECTED_ENTRY", `Expected ${name} at index ${index}.`);
    length.writeBigUInt64BE(BigInt(file.bytes.byteLength));
    hash.update(name + "\0").update(length).update(file.bytes);
  }
  return hash.digest("hex");
}

function readStableFile(path, expected) {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const before = fstatSync(fd);
    if (!before.isFile()) fail("E_FS_NOT_REGULAR", `Expected a regular file: ${path}`);
    if (before.dev !== expected.dev || before.ino !== expected.ino || before.size !== expected.size) {
      fail("E_FS_READ", `File changed before reading: ${path}`);
    }
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (count === 0) fail("E_FS_READ", `File shrank during inspection: ${path}`);
      offset += count;
    }
    const after = fstatSync(fd);
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) {
      fail("E_FS_READ", `File changed while reading: ${path}`);
    }
    return bytes;
  } finally {
    closeSync(fd);
  }
}

function readPackage(directory) {
  const entries = new Map();
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    const stat = lstatSync(path);
    if (entry.isSymbolicLink() || stat.isSymbolicLink()) fail("E_FS_SYMLINK", `Symbolic link: ${path}`);
    if (!entry.isFile() || !stat.isFile()) fail("E_FS_NOT_REGULAR", `Expected a regular file: ${path}`);
    if (!packageNames.has(entry.name)) fail("E_FS_UNEXPECTED_ENTRY", `Unexpected file: ${path}`);
    entries.set(entry.name, stat);
  }
  let pngBytes = 0;
  for (const name of LAYERED_RIG_PACKAGE_FILE_NAMES) {
    const stat = entries.get(name);
    if (!stat) fail(name === rigName ? "E_FS_MISSING_RIG_JSON" : "E_FS_MISSING_TEXTURE", `Missing ${name}.`);
    if (name === rigName) {
      if (stat.size > maxJsonBytes) fail("E_JSON_TOO_LARGE", "rig.json exceeds 262144 bytes.");
    } else {
      if (stat.size > maxPngBytes) fail("E_PNG_TOO_LARGE", `${name} exceeds 524288 bytes.`);
      pngBytes += stat.size;
    }
  }
  if (pngBytes > maxTotalPngBytes) fail("E_PNG_TOTAL_TOO_LARGE", "PNGs exceed 2097152 bytes in total.");
  return LAYERED_RIG_PACKAGE_FILE_NAMES.map((name) => ({
    name, bytes: readStableFile(join(directory, name), entries.get(name))
  }));
}

function normalizeManifest(files) {
  const manifest = files[0];
  const entries = files.map(({ name, bytes }) => ({
    name, kind: "file", byteLength: bytes.length, head: bytes.subarray(0, 33)
  }));
  const current = validateLayeredRigPackage({ entries, rigJson: manifest.bytes });
  if (current.ok) return false;
  if (current.code !== "E_SCHEMA_VERSION") fail(current.code, "Input does not satisfy the layered-rig v1 contract.");

  // The shared validator checks encoding, syntax and duplicate keys before
  // reporting E_SCHEMA_VERSION, so JSON.parse cannot hide a duplicate here.
  const source = manifest.bytes.toString("utf8");
  if (Object.hasOwn(JSON.parse(source), "schemaVersion")) fail("E_SCHEMA_VERSION", "schemaVersion must be 1.");
  const openingBrace = source.indexOf("{") + 1;
  const rest = source.slice(openingBrace);
  const separator = rest.trimStart().startsWith("}") ? "" : ",";
  const bytes = Buffer.from(source.slice(0, openingBrace) + '"schemaVersion":1' + separator + rest);
  entries[0].byteLength = bytes.length;
  const upgraded = validateLayeredRigPackage({ entries, rigJson: bytes });
  if (!upgraded.ok) fail(upgraded.code, "Upgraded manifest does not satisfy the layered-rig v1 contract.");
  manifest.bytes = bytes;
  return true;
}

function canonicalParent(path) {
  try {
    return realpathSync.native(path);
  } catch (error) {
    if (error.code !== "ENOENT" || lstatSync(path, { throwIfNoEntry: false })) throw error;
    return join(canonicalParent(dirname(path)), basename(path));
  }
}

function isWithin(directory, path) {
  const remainder = relative(directory, path);
  return remainder === "" || (remainder !== ".." && !remainder.startsWith(".." + sep) && !isAbsolute(remainder));
}

function checkDestination(output, force) {
  const stat = lstatSync(output, { throwIfNoEntry: false });
  if (!stat) return stat;
  if (!force) fail("E_FS_OUTPUT_EXISTS", `Output already exists: ${output}`);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    fail("E_FS_OUTPUT_NOT_PACKAGE", `Expected a real output directory: ${output}`);
  }
  for (const entry of readdirSync(output, { withFileTypes: true })) {
    if (!packageNames.has(entry.name) || !entry.isFile()) {
      fail("E_FS_OUTPUT_NOT_PACKAGE", `Unexpected output entry: ${join(output, entry.name)}`);
    }
  }
  return stat;
}

function publishPackage(input, outputDir, force, files, packageHash) {
  const requested = resolve(outputDir);
  const parent = canonicalParent(dirname(requested));
  const output = join(parent, basename(requested));
  const destination = lstatSync(output, { throwIfNoEntry: false });
  const canonical = destination && !destination.isSymbolicLink() ? realpathSync.native(output) : output;
  if (isWithin(input, canonical) || isWithin(canonical, input)) {
    fail("E_FS_OUTPUT_OVERLAP", "Input and output directories must not overlap.");
  }
  checkDestination(output, force);
  mkdirSync(parent, { recursive: true });

  const stage = mkdtempSync(join(parent, ".layered-rig-export-"));
  let backup;
  let previous;
  try {
    for (const { name, bytes } of files) writeFileSync(join(stage, name), bytes, { flag: "wx" });
    if (computeLayeredRigCanonicalDigest(readPackage(stage)) !== packageHash) {
      fail("E_FS_DIGEST_MISMATCH", "Staged package changed during write.");
    }
    if (checkDestination(output, force)) {
      backup = mkdtempSync(join(parent, ".layered-rig-export-old-"));
      const saved = join(backup, "previous");
      renameSync(output, saved);
      previous = saved;
    }
    try {
      renameSync(stage, output);
    } catch (error) {
      if (previous) {
        try {
          renameSync(previous, output);
        } catch (restoreError) {
          fail("E_FS_ROLLBACK", `Placement failed (${error.message}). Restore failed (${restoreError.message}). Previous output is at ${previous}.`);
        }
        previous = undefined;
      }
      throw error;
    }
    previous = undefined;
  } finally {
    try {
      rmSync(stage, { recursive: true, force: true });
    } finally {
      // Keep the only copy of the previous output if rollback itself fails.
      if (backup && !previous) rmSync(backup, { recursive: true, force: true });
    }
  }
  return output;
}

export function exportLayeredRigPackage({ inputDir, outputDir, force = false, verifyOnly = false }) {
  if (!inputDir) fail("E_FS_ROOT_INVALID", "An input directory is required.");
  const requested = resolve(inputDir);
  const root = lstatSync(requested, { throwIfNoEntry: false });
  if (!root?.isDirectory()) fail("E_FS_ROOT_INVALID", `Expected a real input directory: ${requested}`);
  const input = realpathSync.native(requested);
  const files = readPackage(input);
  const addedSchemaVersion = normalizeManifest(files);
  const packageHash = computeLayeredRigCanonicalDigest(files);
  const rigJsonBytes = files[0].bytes.length;
  const totalPngBytes = files.slice(1).reduce((total, file) => total + file.bytes.length, 0);
  const summary = {
    packageId: "rig-" + packageHash, packageHash, fileCount: files.length,
    rigJsonBytes, totalPngBytes, totalBytes: rigJsonBytes + totalPngBytes, addedSchemaVersion
  };
  if (verifyOnly) return summary;
  if (!outputDir) fail("E_FS_OUTPUT_REQUIRED", "An output directory is required.");
  return { outputDir: publishPackage(input, outputDir, force === true, files, packageHash), ...summary };
}

function runCli(args) {
  const options = {};
  let json = false;
  if (args.includes("--help")) {
    console.log("Usage: node scripts/export-layered-rig-package.mjs --input <dir> [--output <dir>] [--force] [--verify-only] [--json] [--help]");
    console.log("--output is required unless --verify-only is set. --force replaces only an empty directory or one containing only regular package files.");
    return;
  }
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    switch (flag) {
      case "--input":
      case "--output": {
        const value = args[++i];
        if (!value || value.startsWith("--")) fail("E_ARGS", `Expected a directory after ${flag}.`);
        options[flag === "--input" ? "inputDir" : "outputDir"] = value;
        break;
      }
      case "--force": options.force = true; break;
      case "--verify-only": options.verifyOnly = true; break;
      case "--json": json = true; break;
      default: fail("E_ARGS", `Unknown option: ${flag}`);
    }
  }
  if (!options.inputDir) fail("E_ARGS", "--input is required. Use --help for usage.");
  if (!options.verifyOnly && !options.outputDir) fail("E_ARGS", "--output is required unless --verify-only is set.");
  const result = exportLayeredRigPackage(options);
  if (json) console.log(JSON.stringify(result));
  else for (const [key, value] of Object.entries(result)) console.log(`${key}: ${value}`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    runCli(process.argv.slice(2));
  } catch (error) {
    const code = error.code ?? "E_EXPORT";
    console.error(error.message.startsWith(code + ":") ? error.message : `${code}: ${error.message}`);
    process.exitCode = 1;
  }
}
