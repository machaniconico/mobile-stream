import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("./verify-android-voice-pitch-16kb.mjs", import.meta.url));
const fixtures = mkdtempSync(join(tmpdir(), "voice pitch 16kb "));
const library = "liblivecaster_voice_pitch.so";
const arm64 = `lib/arm64-v8a/${library}`;
const x64 = `lib/x86_64/${library}`;
const arm32 = `lib/armeabi-v7a/${library}`;

afterAll(() => rmSync(fixtures, { recursive: true, force: true }));

function write(name, contents) {
  const path = join(fixtures, name);
  writeFileSync(path, contents);
  return path;
}

function verify(...args) {
  const result = spawnSync(process.execPath, [script, ...args, "--json"], { encoding: "utf8" });
  expect(result.error).toBeUndefined();
  expect(result.stderr).toBe("");
  const report = JSON.parse(result.stdout);
  expect(result.status).toBe(report.ok ? 0 : 1);
  return report;
}

function elf(segments = [{}], { is64 = true, bigEndian = false } = {}) {
  const headerSize = is64 ? 64 : 52;
  const entrySize = is64 ? 56 : 32;
  const data = Buffer.alloc(headerSize + segments.length * entrySize);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const u16 = (at, value) => view.setUint16(at, value, !bigEndian);
  const u32 = (at, value) => view.setUint32(at, value, !bigEndian);
  const address = (at, value) => {
    if (is64) view.setBigUint64(at, BigInt(value), !bigEndian);
    else u32(at, value);
  };
  data.set([0x7f, 0x45, 0x4c, 0x46, is64 ? 2 : 1, bigEndian ? 2 : 1, 1]);
  u16(16, 3); // ET_DYN
  u16(18, is64 ? 183 : 40); // EM_AARCH64 / EM_ARM
  u32(20, 1);
  address(is64 ? 32 : 28, headerSize);
  u16(is64 ? 52 : 40, headerSize);
  u16(is64 ? 54 : 42, entrySize);
  u16(is64 ? 56 : 44, segments.length);
  for (const [index, segment] of segments.entries()) {
    const { type = 1, align = 16384, offset = 0, vaddr = 0, filesz = 0, memsz = filesz } = segment;
    const start = headerSize + index * entrySize;
    u32(start, type);
    address(start + (is64 ? 8 : 4), offset);
    address(start + (is64 ? 16 : 8), vaddr);
    address(start + (is64 ? 32 : 16), filesz);
    address(start + (is64 ? 40 : 20), memsz);
    address(start + (is64 ? 48 : 28), align);
  }
  return data;
}

function zip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content, deflate = false, usesDescriptor = false] of entries) {
    const filename = Buffer.from(name);
    const payload = deflate ? deflateRawSync(content) : content;
    const checksum = crc32(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt16LE(filename.length, 26);
    locals.push(local, filename, payload);
    if (usesDescriptor) {
      local.writeUInt16LE(0x0008, 6);
      const descriptor = Buffer.alloc(16);
      descriptor.writeUInt32LE(0x08074b50, 0);
      descriptor.writeUInt32LE(checksum, 4);
      descriptor.writeUInt32LE(payload.length, 8);
      descriptor.writeUInt32LE(content.length, 12);
      locals.push(descriptor);
    } else {
      local.writeUInt32LE(checksum, 14);
      local.writeUInt32LE(payload.length, 18);
      local.writeUInt32LE(content.length, 22);
    }

    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(20, 4);
    record.writeUInt16LE(20, 6);
    record.writeUInt16LE(usesDescriptor ? 0x0008 : 0, 8);
    record.writeUInt16LE(deflate ? 8 : 0, 10);
    record.writeUInt32LE(checksum, 16);
    record.writeUInt32LE(payload.length, 20);
    record.writeUInt32LE(content.length, 24);
    record.writeUInt16LE(filename.length, 28);
    record.writeUInt32LE(offset, 42);
    central.push(record, filename);
    offset += local.length + filename.length + payload.length + (usesDescriptor ? 16 : 0);
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

describe("direct ELF verification", () => {
  it("accepts multiple paths, both ELF classes and nonzero matching page residues", () => {
    const first = write("aligned64.so", elf([{ offset: 123, vaddr: (1n << 60n) + 123n }, { type: 4, align: 1 }]));
    const second = write("aligned32.so", elf([{ offset: 73, vaddr: 32768 + 73, align: 32768, filesz: 11 }], { is64: false }));
    const third = write("aligned64be.so", elf([{}], { bigEndian: true }));
    const result = verify("--so", first, second, "--so", third);
    expect(result.ok).toBe(true);
    expect(result.libraries).toEqual([
      { path: first, elfClass: 64, loadSegments: 1, errors: [] },
      { path: second, elfClass: 32, loadSegments: 1, errors: [] },
      { path: third, elfClass: 64, loadSegments: 1, errors: [] }
    ]);
  });

  it.each([
    ["4kb", elf([{}, { align: 4096 }]), "PT_LOAD[1] p_align=4096"],
    ["non-power-of-two", elf([{ align: 24576 }]), "p_align=24576 is not a power of two"],
    ["offset", elf([{ offset: 123, vaddr: (1n << 60n) + 124n }]), "differ modulo 16384"],
    ["truncated-load", elf([{ offset: 16384, filesz: 1, memsz: 1 }]), "exceeds ELF file bounds"],
    ["filesz-exceeds-memsz", elf([{ filesz: 2, memsz: 1 }]), "p_filesz=2 exceeds p_memsz=1"],
    ["big-endian-alignment", elf([{ align: 32768, vaddr: 16384 }], { is64: false, bigEndian: true }), "differ modulo 32768"],
    ["garbage", Buffer.from("not ELF"), "Invalid ELF magic"],
    ["truncated-header", elf().subarray(0, 63), "Truncated ELF header"],
    ["truncated-segment", elf().subarray(0, -1), "truncated ELF program header table"],
    ["no-load-segments", elf([{ type: 4 }]), "no PT_LOAD segments"]
  ])("rejects %s", (name, data, message) => {
    const result = verify("--so", write(`${name}.so`, data));
    expect(result.ok).toBe(false);
    expect(result.errors.join("\n")).toContain(message);
  });

  it("rejects an invalid ELF32 segment", () => {
    const result = verify("--so", write("4kb32.so", elf([{ align: 4096 }], { is64: false })));
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain("p_align=4096");
  });
});

describe("APK verification", () => {
  it("verifies stored and deflated entries for arm64, x86_64, and armeabi-v7a", () => {
    const data = zip([[arm64, elf()], [x64, elf(), true], [arm32, elf([{}], { is64: false })]]);
    const path = write("enabled.apk", data);
    const result = verify("--apk", path, "--expect=present");
    expect(result.ok).toBe(true);
    expect(result.libraries.map(({ path, elfClass }) => [path, elfClass])).toEqual([
      [`${path}:${arm64}`, 64], [`${path}:${x64}`, 64], [`${path}:${arm32}`, 32]
    ]);
  });

  it("accepts x86 and riscv64 entries that use data descriptors", () => {
    const data = zip([
      [`lib/x86/${library}`, elf([{}], { is64: false }), false, true],
      [`lib/riscv64/${library}`, elf(), true, true]
    ]);
    const result = verify("--apk", write("data-descriptors.apk", data));
    expect(result.ok).toBe(true);
    expect(result.libraries.map(({ elfClass }) => elfClass)).toEqual([32, 64]);
  });

  it("fails when one ABI is misaligned even if another passes", () => {
    const path = write("mixed.apk", zip([[arm64, elf()], [x64, elf([{ align: 4096 }]), true]]));
    const result = verify("--apk", path);
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain(`${x64}: PT_LOAD[0] p_align=4096`);
  });

  it("rejects an ELF32 payload in a 64-bit ABI", () => {
    const path = write("wrong-class.apk", zip([[arm64, elf([{}], { is64: false })]]));
    const result = verify("--apk", path);
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain("arm64-v8a requires ELF64");
  });

  it.each(["x86", "armeabi-v7a"])("rejects an ELF64 payload in %s", (abi) => {
    const path = write(`wrong-class-${abi}.apk`, zip([[`lib/${abi}/${library}`, elf()]]));
    const result = verify("--apk", path, "--expect=present");
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain(`${abi} requires ELF32`);
  });

  it("passes absent and fails present when an APK contains no matching entries", () => {
    const path = write("disabled.apk", zip([["lib/arm64-v8a/libother.so", elf()]]));
    expect(verify("--apk", path, "--expect=absent")).toMatchObject({ ok: true, libraries: [] });
    const result = verify("--apk", path, "--expect=present");
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain("is missing");
  });

  it.each([arm64, arm32, `assets/${library}`])("fails absent for %s even with an invalid payload", (name) => {
    const path = write("unexpected.apk", zip([[name, Buffer.from("not ELF")]]));
    const result = verify("--apk", path, "--expect=absent");
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain(name);
  });

  it("fails absent for a truncated ZIP", () => {
    const path = write("truncated.apk", zip([[arm64, elf()]]).subarray(0, -1));
    const result = verify("--apk", path, "--expect=absent");
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain("Invalid APK ZIP central directory");
  });

  it("rejects a renamed central-directory entry in absent mode", () => {
    const data = zip([["classes.dex", Buffer.from("dex")], [arm64, elf()]]);
    const directory = data.readUInt32LE(data.length - 6);
    const target = directory + 46 + Buffer.byteLength("classes.dex");
    data[target + 46 + Buffer.byteLength(arm64) - 1] ^= 1;
    const result = verify("--apk", write("mismatched-name.apk", data), "--expect=absent");
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain("Invalid APK ZIP local entry name");
  });

  it("rejects an invalid local header signature for an unrelated entry in absent mode", () => {
    const data = zip([["classes.dex", Buffer.from("dex")]]);
    data.writeUInt32LE(0, 0);
    const result = verify("--apk", write("bad-local-signature.apk", data), "--expect=absent");
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain("Invalid APK ZIP local header");
  });

  it.each([["compressed", 18], ["uncompressed", 22]])("rejects a mismatched local %s size without a data descriptor", (name, offset) => {
    const data = zip([[arm64, elf()]]);
    data.writeUInt32LE(0, offset);
    const result = verify("--apk", write(`bad-${name}-size.apk`, data), "--expect=present");
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain("Invalid APK ZIP local entry sizes");
  });

  it("rejects a mismatched local compression method", () => {
    const data = zip([[arm64, elf()]]);
    data.writeUInt16LE(8, 8);
    const result = verify("--apk", write("bad-local-method.apk", data), "--expect=present");
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain("Invalid APK ZIP local header");
  });

  it.each(["..", ".", "unknown", "arm64-v8a/extra", "arm64-v8a/../x86"])("rejects an invalid APK library directory %s", (directory) => {
    const data = zip([[arm64, elf()], [`lib/${directory}/${library}`, elf()]]);
    const result = verify("--apk", write("invalid-abi.apk", data), "--expect=present");
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain("Expected APK library under lib/<abi>/");
  });

  it("rejects duplicate target entries", () => {
    const path = write("duplicate.apk", zip([[arm64, elf()], [arm64, elf()]]));
    const result = verify("--apk", path);
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain("Duplicate APK ZIP entry");
  });

  it("rejects a damaged APK payload with an intact ELF header", () => {
    const data = zip([[arm64, elf()]]);
    data[30 + Buffer.byteLength(arm64) + 16] ^= 1;
    const result = verify("--apk", write("damaged.apk", data));
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain("size or CRC");
  });
});

it.each([
  [],
  ["--so"],
  ["--so", "pitch.so", "--apk", "app.apk"],
  ["--apk", "app.apk", "--expect=unknown"],
  ["--so", "pitch.so", "--expect=absent"],
  ["--apk", "app.apk", "unexpected.apk"]
])("rejects invalid CLI arguments %j", (...args) => {
  expect(verify(...args).ok).toBe(false);
});
