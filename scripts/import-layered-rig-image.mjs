import { constants, closeSync, fstatSync, linkSync, lstatSync, mkdtempSync, openSync,
  readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compileFunction } from "node:vm";
import { PNG } from "pngjs";
import ts from "typescript";

const usage = "Usage: import-layered-rig-image <input.png> [--landmarks <json>] (--output <path.zip> | --verify-only) [--json]";

// Compile the trusted local graph in memory. No global require hooks, intermediate
// files or Node experimental TypeScript flags are needed on Node 22.11.
function loadDomain() {
  const cache = new Map();
  function load(filename) {
    if (cache.has(filename)) return cache.get(filename);
    const exports = {};
    cache.set(filename, exports);
    const require = createRequire(filename);
    const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
      fileName: filename,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
    });
    const evaluate = compileFunction(outputText, ["exports", "require"], { filename });
    evaluate(exports, specifier => specifier.startsWith(".")
      ? load(resolve(dirname(filename), specifier + ".ts")) : require(specifier));
    return exports;
  }
  const domain = fileURLToPath(new URL("../src/domain/", import.meta.url));
  return { ...load(join(domain, "singleImageLayeredRigSegmentation.ts")),
    ...load(join(domain, "singleImageLayeredRigGenerator.ts")) };
}

function readRegular(path) {
  const expected = lstatSync(path);
  if (!expected.isFile()) throw new Error("Expected a regular file without symlinks");
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.ino !== expected.ino || stat.dev !== expected.dev) throw new Error("Input changed");
    if (stat.size > 16 * 1024 * 1024) throw new Error("File exceeds 16 MiB");
    const bytes = Buffer.alloc(stat.size);
    for (let offset = 0; offset < bytes.length;) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) throw new Error("Truncated input");
      offset += count;
    }
    if (fstatSync(fd).size !== bytes.length) throw new Error("Input changed");
    return bytes;
  } finally {
    closeSync(fd);
  }
}

function decode(bytes, domain) {
  if (bytes.length < 33 || bytes.subarray(0, 16).toString("hex") !== "89504e470d0a1a0a0000000d49484452") {
    throw new Error("Invalid PNG header");
  }
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (!width || !height || Math.max(width, height) > domain.SINGLE_IMAGE_RIG_MAX_DIMENSION ||
      width * height > domain.SINGLE_IMAGE_RIG_MAX_DECODED_PIXELS) throw new Error("E_ILLUSTRATION_DIMENSIONS");
  // pngjs accepts repeated IHDRs. Never let a later chunk override the inspected dimensions.
  for (let offset = 33; offset < bytes.length;) {
    if (bytes.length - offset < 12 || bytes.readUInt32BE(offset + 4) === 0x49484452) throw new Error("Invalid PNG chunk");
    offset += bytes.readUInt32BE(offset) + 12;
    if (offset > bytes.length) throw new Error("Truncated PNG chunk");
  }
  return PNG.sync.read(bytes);
}

function publish(output, bytes) {
  const dir = mkdtempSync(join(dirname(resolve(output)), ".layered-rig-"));
  try {
    const staged = join(dir, "package.zip");
    writeFileSync(staged, bytes, { flag: "wx" });
    // Atomic no-clobber publication, including when the destination is a symlink.
    linkSync(staged, resolve(output));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main(args) {
  if (args.includes("--help")) return console.log(usage);
  let input, landmarks, output, verifyOnly = false;
  const json = args.includes("--json");
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--json") continue;
    if (arg === "--verify-only") verifyOnly = true;
    else if (arg === "--landmarks" || arg === "--output") {
      const value = args[++i];
      if (!value || value.startsWith("--")) throw new Error(usage);
      if (arg === "--landmarks") landmarks = value;
      else output = value;
    } else if (arg.startsWith("-") || input) throw new Error(usage);
    else input = arg;
  }
  if (verifyOnly && output) throw new Error(`--verify-only cannot be combined with --output. ${usage}`);
  if (!input || (!output && !verifyOnly)) throw new Error(usage);
  const bytes = readRegular(input);
  const detectorAnalysis = landmarks ? JSON.parse(readRegular(landmarks).toString("utf8")) : null;
  const domain = loadDomain();
  const { width, height, data } = decode(bytes, domain);
  const result = await domain.generateLayeredRigFromSingleImage({ width, height, data, detectorAnalysis });
  if (!result.ok) throw new Error([...result.reasonCodes, result.underlyingCode].filter(Boolean).join(", ") || result.grade);
  const layers = JSON.parse(Buffer.from(result.files[0].bytes).toString("utf8")).layers;
  for (const [i, layer] of layers.entries()) {
    const png = PNG.sync.read(Buffer.from(result.files[i + 1].bytes));
    const empty = result.segmentation.partMasks[layer.id].absentOptional;
    if (png.width !== layer.rect.width || png.height !== layer.rect.height ||
      (empty ? png.data.length !== 4 || png.data.some(Boolean) : !png.data.some((v, k) => k % 4 === 3 && v))) {
      throw new Error("Invalid texture " + layer.id);
    }
  }
  if (!verifyOnly) publish(output, await result.createZip());
  const { packageId, partCount, fidelity, reconstruction: { downfitAttempts } } = result;
  console.log(json ? JSON.stringify({ ok: true, packageId, partCount, fidelity, downfitAttempts, verifyOnly }) : packageId);
}

const args = process.argv.slice(2);
main(args).catch(error => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(args.includes("--json") ? JSON.stringify({ ok: false, error: message }) : message);
  process.exitCode = 1;
});
