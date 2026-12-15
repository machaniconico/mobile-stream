import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { crc32, inflateRawSync } from "node:zlib";

const PAGE_SIZE = 16384n;
const LIBRARY = "liblivecaster_voice_pitch.so";
const APK_LIBRARY_PATH = /^lib\/([^/]+)\/liblivecaster_voice_pitch\.so$/u;
const ABIS_64 = new Set(["arm64-v8a", "x86_64", "riscv64"]);
const ABIS_32 = new Set(["armeabi-v7a", "x86"]);
const ANDROID_ABIS = new Set([...ABIS_64, ...ABIS_32]);
const USAGE = [
  "Usage:",
  "  node scripts/verify-android-voice-pitch-16kb.mjs --so <path> [<path> ...] [--json]",
  "  node scripts/verify-android-voice-pitch-16kb.mjs --apk <path> [--expect=present|absent] [--json]"
].join("\n");

function inspectElf(buffer, abi) {
  if (buffer.subarray(0, 4).toString("hex") !== "7f454c46") throw new Error("Invalid ELF magic");
  const elfClass = buffer[4];
  const encoding = buffer[5];
  const is64 = elfClass === 2;
  if (elfClass !== 1 && !is64) throw new Error("Unsupported or missing ELF class");
  if (encoding !== 1 && encoding !== 2) throw new Error("Unsupported or missing ELF byte order");
  if (ABIS_64.has(abi) && !is64) throw new Error(`${abi} requires ELF64`);
  if (ABIS_32.has(abi) && is64) throw new Error(`${abi} requires ELF32`);

  const headerSize = is64 ? 64 : 52;
  const programHeaderSize = is64 ? 56 : 32;
  if (buffer.length < headerSize) throw new Error("Truncated ELF header");

  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const littleEndian = encoding === 1;
  const u16 = (at) => view.getUint16(at, littleEndian);
  const u32 = (at) => view.getUint32(at, littleEndian);
  const address = (at) => is64 ? view.getBigUint64(at, littleEndian) : BigInt(u32(at));
  const tableOffset = address(is64 ? 32 : 28);
  const entrySize = u16(is64 ? 54 : 42);
  const entryCount = u16(is64 ? 56 : 44);
  if (entryCount === 0) throw new Error("ELF has no program headers");
  if (entryCount === 0xffff) throw new Error("Extended ELF program header counts are unsupported");
  if (entrySize < programHeaderSize || tableOffset < BigInt(headerSize) ||
      tableOffset + BigInt(entrySize * entryCount) > BigInt(buffer.length)) {
    throw new Error("Invalid or truncated ELF program header table");
  }

  let loadSegments = 0;
  const errors = [];
  for (let index = 0; index < entryCount; index += 1) {
    const start = Number(tableOffset) + index * entrySize;
    if (u32(start) !== 1) continue; // PT_LOAD
    loadSegments += 1;
    const offset = address(start + (is64 ? 8 : 4));
    const vaddr = address(start + (is64 ? 16 : 8));
    const filesz = address(start + (is64 ? 32 : 16));
    const memsz = address(start + (is64 ? 40 : 20));
    const align = address(start + (is64 ? 48 : 28));
    const validAlign = align >= PAGE_SIZE && (align & (align - 1n)) === 0n;
    if (align < PAGE_SIZE) {
      errors.push(`PT_LOAD[${index}] p_align=${align} is below ${PAGE_SIZE}`);
    } else if (!validAlign) {
      errors.push(`PT_LOAD[${index}] p_align=${align} is not a power of two`);
    }
    if (offset % PAGE_SIZE !== vaddr % PAGE_SIZE) {
      errors.push(`PT_LOAD[${index}] p_offset=${offset} and p_vaddr=${vaddr} differ modulo ${PAGE_SIZE}`);
    } else if (validAlign && offset % align !== vaddr % align) {
      errors.push(`PT_LOAD[${index}] p_offset=${offset} and p_vaddr=${vaddr} differ modulo ${align}`);
    }
    if (offset + filesz > BigInt(buffer.length)) {
      errors.push(`PT_LOAD[${index}] p_offset=${offset} plus p_filesz=${filesz} exceeds ELF file bounds`);
    }
    if (filesz > memsz) {
      errors.push(`PT_LOAD[${index}] p_filesz=${filesz} exceeds p_memsz=${memsz}`);
    }
  }
  if (loadSegments === 0) throw new Error("ELF has no PT_LOAD segments");
  return { elfClass: is64 ? 64 : 32, loadSegments, errors };
}

function apkDirectory(apk) {
  // The end record is followed by at most 65535 bytes of ZIP comment.
  const firstPossibleEnd = Math.max(0, apk.length - 22 - 0xffff);
  for (let end = apk.length - 22; end >= firstPossibleEnd; end -= 1) {
    if (apk.readUInt32LE(end) !== 0x06054b50 || end + 22 + apk.readUInt16LE(end + 20) !== apk.length) continue;
    const count = apk.readUInt16LE(end + 10);
    const offset = apk.readUInt32LE(end + 16);
    const size = apk.readUInt32LE(end + 12);
    if (apk.readUInt32LE(end + 4) !== 0 || count !== apk.readUInt16LE(end + 8)) {
      throw new Error("Multi-disk APK ZIP archives are unsupported");
    }
    if (count === 0xffff || offset === 0xffffffff || size === 0xffffffff) {
      throw new Error("ZIP64 APK archives are unsupported");
    }
    if (offset + size === end) return { offset, end, count };
  }
  throw new Error("Invalid APK ZIP central directory");
}

function apkLibraries(apk, directory) {
  const libraries = new Map();
  let entry = directory.offset;
  for (let index = 0; index < directory.count; index += 1) {
    if (entry + 46 > directory.end || apk.readUInt32LE(entry) !== 0x02014b50) {
      throw new Error("Invalid APK ZIP central directory entry");
    }
    const nameStart = entry + 46;
    const nameEnd = nameStart + apk.readUInt16LE(entry + 28);
    const next = nameEnd + apk.readUInt16LE(entry + 30) + apk.readUInt16LE(entry + 32);
    if (next > directory.end) throw new Error("Truncated APK ZIP central directory entry");
    const filename = apk.subarray(nameStart, nameEnd);
    const { start, end } = validateApkLocalEntry(apk, directory, entry, filename);
    const name = filename.toString("utf8");
    if (name === LIBRARY || name.endsWith(`/${LIBRARY}`)) {
      if (libraries.has(name)) throw new Error(`Duplicate APK ZIP entry: ${name}`);
      libraries.set(name, { entry, start, end });
    }
    entry = next;
  }
  if (entry !== directory.end) throw new Error("Invalid APK ZIP central directory size");
  return libraries;
}

function validateApkLocalEntry(apk, directory, entry, filename) {
  const offset = apk.readUInt32LE(entry + 42);
  const flags = apk.readUInt16LE(entry + 8);
  const method = apk.readUInt16LE(entry + 10);
  const compressedSize = apk.readUInt32LE(entry + 20);
  const size = apk.readUInt32LE(entry + 24);
  if (offset + 30 > directory.offset || apk.readUInt32LE(offset) !== 0x04034b50 ||
      flags !== apk.readUInt16LE(offset + 6) || method !== apk.readUInt16LE(offset + 8)) {
    throw new Error("Invalid APK ZIP local header");
  }
  if (!(flags & 0x0008) &&
      (compressedSize !== apk.readUInt32LE(offset + 18) || size !== apk.readUInt32LE(offset + 22))) {
    throw new Error("Invalid APK ZIP local entry sizes");
  }
  const nameStart = offset + 30;
  const nameEnd = nameStart + apk.readUInt16LE(offset + 26);
  const start = nameEnd + apk.readUInt16LE(offset + 28);
  const end = start + compressedSize;
  if (end > directory.offset) throw new Error("Invalid APK ZIP local entry bounds");
  if (!apk.subarray(nameStart, nameEnd).equals(filename)) throw new Error("Invalid APK ZIP local entry name");
  return { start, end };
}

function readApkLibrary(apk, { entry, start, end }) {
  const flags = apk.readUInt16LE(entry + 8);
  const method = apk.readUInt16LE(entry + 10);
  const size = apk.readUInt32LE(entry + 24);
  if (flags & 1 || apk.readUInt16LE(entry + 34) !== 0) {
    throw new Error("Encrypted or multi-disk APK ZIP entry");
  }
  const compressed = apk.subarray(start, end);
  let content;
  if (method === 0) content = compressed;
  else if (method === 8) content = inflateRawSync(compressed, { maxOutputLength: Math.max(1, size) });
  else throw new Error(`Unsupported APK ZIP compression method: ${method}`);
  if (content.length !== size || crc32(content) !== apk.readUInt32LE(entry + 16)) {
    throw new Error("Invalid APK ZIP entry size or CRC");
  }
  return content;
}

function inspectLibrary(path, read, abi) {
  try {
    return { path, ...inspectElf(read(), abi) };
  } catch (error) {
    return { path, errors: [error.message] };
  }
}

function inspectApk(path, expectation) {
  const apk = readFileSync(path);
  const directory = apkDirectory(apk);
  const entries = apkLibraries(apk, directory);
  if (expectation === "absent") {
    if (entries.size > 0) throw new Error(`Unexpected ${LIBRARY} in ${path}: ${[...entries.keys()].join(", ")}`);
    return [];
  }
  if (entries.size === 0) throw new Error(`${LIBRARY} is missing from ${path}`);
  return [...entries].map(([name, entry]) => {
    const abi = APK_LIBRARY_PATH.exec(name)?.[1];
    return inspectLibrary(`${path}:${name}`, () => {
      if (!ANDROID_ABIS.has(abi)) throw new Error("Expected APK library under lib/<abi>/ with a valid Android ABI");
      return readApkLibrary(apk, entry);
    }, abi);
  });
}

function verify(args) {
  const { values, tokens } = parseArgs({
    args,
    options: {
      so: { type: "string", multiple: true },
      apk: { type: "string" },
      expect: { type: "string" },
      json: { type: "boolean" }
    },
    allowPositionals: true,
    tokens: true
  });
  const { so, apk, expect } = values;
  const soPaths = [];
  let acceptsPath = false;
  for (const token of tokens) {
    if (token.kind === "positional") {
      if (!acceptsPath || !token.value) throw new Error(USAGE);
      soPaths.push(token.value);
    } else {
      acceptsPath = token.name === "so";
      if (acceptsPath) soPaths.push(token.value);
    }
  }
  if (so?.length && so.every(Boolean) && apk === undefined && expect === undefined) {
    return { mode: "so", libraries: soPaths.map((path) => inspectLibrary(path, () => readFileSync(path))) };
  }
  if (apk && !so && (expect === undefined || expect === "present" || expect === "absent") &&
      tokens.filter((token) => token.name === "apk").length === 1 &&
      tokens.filter((token) => token.name === "expect").length <= 1) {
    const expectation = expect ?? "present";
    return { mode: "apk", path: apk, expectation, libraries: inspectApk(apk, expectation) };
  }
  throw new Error(USAGE);
}

const args = process.argv.slice(2);
let report;
try {
  const result = verify(args);
  const errors = result.libraries.flatMap(({ path, errors }) => errors.map((error) => `${path}: ${error}`));
  report = { ok: errors.length === 0, ...result, errors };
} catch (error) {
  report = { ok: false, errors: [error.message] };
}

if (args.includes("--json")) console.log(JSON.stringify(report));
else if (!report.ok) console.error(report.errors.join("\n"));
else if (report.expectation === "absent") console.log(`Verified ${LIBRARY} is absent from ${report.path}.`);
else console.log(`Verified 16 KiB PT_LOAD alignment in ${report.libraries.length} ELF file(s).`);
if (!report.ok) process.exitCode = 1;
