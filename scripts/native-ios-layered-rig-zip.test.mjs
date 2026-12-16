import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");
const host = "ios/MobileLiveCaster";
const upload = "ios/MobileLiveCasterBroadcastUpload";
const read = (path) => readFileSync(join(root, path), "utf8");
const fixture = JSON.parse(read("src/domain/__fixtures__/layered-rig-package-contract.json"));
const files = [
  { name: "rig.json", bytes: Buffer.from(JSON.stringify(fixture.base.rig)) },
  ...fixture.layerIds.map((id) => {
    const name = `${id}.png`;
    return { name, bytes: Buffer.from(fixture.base.entries.find((entry) => entry.name === name).headHex, "hex") };
  }),
];
const invalid = "E_FS_ROOT_INVALID";
const cancelled = "E_RIG_STAGE_CANCELLED";

function packageHash(records) {
  const hash = createHash("sha256").update("mlc-layered-rig-package-v1\n");
  for (const { name, bytes } of records) {
    const length = Buffer.alloc(8);
    length.writeBigUInt64BE(BigInt(bytes.length));
    hash.update(name).update(Buffer.from([0])).update(length).update(bytes);
  }
  return hash.digest("hex");
}

const digest = packageHash(files);
const wrapper = `rig-${digest}`;
const wrongWrapper = `rig-${"0".repeat(64)}`;
const wrapped = (prefix) => files.map((file) => ({ ...file, name: `${prefix}/${file.name}` }));
const replace = (index, changes, records = files) =>
  records.map((record, i) => (i === index ? { ...record, ...changes } : record));

function archive(records, { reverseCentral = false, comment = Buffer.alloc(0) } = {}) {
  const locals = [];
  const central = [];
  let localOffset = 0;
  for (const {
    name, bytes, method = 0, level, descriptor, flags = 0, hostID = 0,
    attrs = 0, extra = Buffer.alloc(0), payload, size = bytes.length,
  } of records) {
    const path = Buffer.from(name);
    const data = payload ?? (method === 8 ? deflateRawSync(bytes, { level }) : bytes);
    const crc = crc32(bytes);
    const bits = flags | (descriptor ? 8 : 0);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(bits, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0x21, 12);
    if (!descriptor) {
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(data.length, 18);
      local.writeUInt32LE(size, 22);
    }
    local.writeUInt16LE(path.length, 26);
    local.writeUInt16LE(extra.length, 28);

    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50);
    header.writeUInt16LE(20 | (hostID << 8), 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(bits, 8);
    header.writeUInt16LE(method, 10);
    header.writeUInt16LE(0x21, 14);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(data.length, 20);
    header.writeUInt32LE(size, 24);
    header.writeUInt16LE(path.length, 28);
    header.writeUInt16LE(extra.length, 30);
    header.writeUInt32LE(attrs, 38);
    header.writeUInt32LE(localOffset, 42);
    central.push(Buffer.concat([header, path, extra]));
    locals.push(local, path, extra, data);
    localOffset += local.length + path.length + extra.length + data.length;
    if (descriptor) {
      const signed = descriptor === "signed";
      const start = signed ? 4 : 0;
      const trailer = Buffer.alloc(start + 12);
      if (signed) trailer.writeUInt32LE(0x08074b50);
      trailer.writeUInt32LE(crc, start);
      trailer.writeUInt32LE(data.length, start + 4);
      trailer.writeUInt32LE(size, start + 8);
      locals.push(trailer);
      localOffset += trailer.length;
    }
  }
  if (reverseCentral) central.reverse();
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(records.length, 8);
  end.writeUInt16LE(records.length, 10);
  end.writeUInt32LE(central.reduce((size, record) => size + record.length, 0), 12);
  end.writeUInt32LE(localOffset, 16);
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...locals, ...central, end, comment]);
}

function writeMatrix(scratch) {
  const cases = [];
  function add(label, bytes, expectation) {
    const filename = `case-${cases.length}.${expectation.extension ?? "ZIP"}`;
    if (bytes) writeFileSync(join(scratch, filename), bytes);
    cases.push({ label, filename, ...expectation });
  }
  function accept(label, records, zip = archive(records)) {
    add(label, zip, { hash: packageHash(records) });
  }
  function reject(label, zip, code = invalid, extra = {}) {
    add(label, zip, { code, ...extra });
  }

  const flat = archive(files);
  accept("Web Studio Store", files, archive(wrapped(wrapper)));
  accept("flat Store", files, flat);
  accept("flat raw Deflate, reversed locals", files, archive([...files].reverse().map((file) => ({ ...file, method: 8 }))));
  for (const descriptor of ["signed", "unsigned"]) {
    accept(`${descriptor} Deflate descriptor`, files, archive(files.map((file) => ({ ...file, method: 8, descriptor }))));
  }
  accept("Store descriptor", files, archive(files.map((file) => ({ ...file, descriptor: "unsigned" }))));
  accept("reversed central directory and comment", files, archive(files, {
    reverseCentral: true, comment: Buffer.from("archive comment"),
  }));
  accept("regular Unix entry, UTF-8 flag, benign extra field", files, archive(replace(0, {
    hostID: 3, attrs: 0x81a40000, flags: 0x800, extra: Buffer.from([2, 0, 0, 0]),
  })));
  const wideJson = Buffer.concat([files[0].bytes, Buffer.alloc(136_000 - files[0].bytes.length, 32)]);
  const wide = replace(0, { bytes: wideJson, method: 8, level: 0 });
  accept("Deflate stream crosses the input chunk boundary", wide);

  for (const name of [
    "", "/rig.json", "C:/rig.json", "./rig.json", "../rig.json", ".", "..",
    `${wrapper}/../rig.json`, `${wrapper}/sub/rig.json`, `${wrapper}/`, "rig\\rig.json",
    "rig\0.json", "__MACOSX/rig.json", `${wrapper.toUpperCase()}/rig.json`,
  ]) {
    reject(`unsafe path ${JSON.stringify(name)}`, archive(replace(0, { name })), "E_FS_PATH_ESCAPE");
  }
  reject("mixed bare/wrapped paths", archive(replace(0, { name: "rig.json" }, wrapped(wrapper))), "E_FS_PATH_ESCAPE");
  reject("mixed wrappers", archive(replace(0, { name: `${wrongWrapper}/rig.json` }, wrapped(wrapper))), "E_FS_PATH_ESCAPE");
  reject("wrapper hash", archive(wrapped(wrongWrapper)), "E_RIG_STAGE_PACKAGE_ID");
  reject("22 records", archive([...files, files[0]]), "E_FS_UNEXPECTED_ENTRY");
  reject("duplicate", archive(replace(20, { name: files[19].name })), "E_FS_UNEXPECTED_ENTRY");
  reject("extra", archive(replace(20, { name: "extra.png" })), "E_FS_UNEXPECTED_ENTRY");
  reject("case-sensitive names", archive(replace(0, { name: "RIG.json" })), "E_FS_UNEXPECTED_ENTRY");
  reject("missing JSON", archive(files.slice(1)), "E_FS_MISSING_RIG_JSON");
  reject("empty archive", archive([]), "E_FS_MISSING_RIG_JSON");
  reject("missing PNG", archive(files.slice(0, -1)), "E_FS_MISSING_TEXTURE");
  for (const hostID of [3, 19]) {
    reject(`symlink (host ${hostID})`, archive(replace(0, { hostID, attrs: 0xa1ff0000 })), "E_FS_SYMLINK");
  }
  for (const attrs of [0x10, 0x41ff0000, 0x11a40000, 0x61a40000]) {
    reject(`non-regular entry (${attrs})`, archive(replace(0, { hostID: 3, attrs })), "E_FS_NOT_REGULAR");
  }
  for (const flags of [1, 4, 0x20, 0x40, 0x2000]) {
    reject(`unsupported flags (${flags})`, archive(replace(0, { flags })));
  }
  reject("unsupported method", archive(replace(0, { method: 12 })));
  reject("ZIP64 extra", archive(replace(0, { extra: Buffer.from([1, 0, 0, 0]) })));
  reject("malformed extra", archive(replace(0, { extra: Buffer.from([2, 0, 2, 0, 1]) })));
  reject("wrong extension", flat, invalid, { extension: "txt" });
  reject("missing source", null, "E_RIG_STAGE_IO");

  const end = flat.length - 22;
  const central = flat.readUInt32LE(end + 16);
  const firstData = 30 + files[0].name.length;
  const mutations = [
    ["incorrect CRC", (zip) => { zip[firstData] ^= 1; }],
    ["local name mismatch", (zip) => { zip[30] = 82; }],
    ["local flags mismatch", (zip) => { zip[6] = 8; }],
    ["local method mismatch", (zip) => { zip[8] = 8; }],
    ["split archive", (zip) => { zip[end + 4] = 1; }],
    ["central record on another disk", (zip) => { zip[central + 34] = 1; }],
    ["count mismatch", (zip) => { zip[end + 8] = 20; }],
    ["central size mismatch", (zip) => zip.writeUInt32LE(0, end + 12)],
    ["central range overflow", (zip) => zip.writeUInt32LE(0xffffffff, end + 16)],
    ["overlapping locals", (zip) => zip.writeUInt32LE(0, central + 46 + files[0].name.length + 42)],
    ["unreferenced leading bytes", (zip) => zip.writeUInt32LE(1, central + 42)],
    ["unreferenced gap", (zip) => {
      zip.writeUInt32LE(files[0].bytes.length - 1, 18);
      zip.writeUInt32LE(files[0].bytes.length - 1, central + 20);
    }],
  ];
  for (const [label, mutate] of mutations) {
    const zip = Buffer.from(flat);
    mutate(zip);
    reject(label, zip);
  }
  reject("truncated EOCD", flat.subarray(0, -1));
  reject("appended byte", Buffer.concat([flat, Buffer.from([0])]));
  reject("decompressed length mismatch", archive(replace(0, { size: 1 })));
  const descriptor = firstData + files[0].bytes.length;
  const described = archive(replace(0, { descriptor: "signed" }));
  for (const [label, offset] of [["descriptor signature", descriptor], ["descriptor CRC", descriptor + 4]]) {
    const zip = Buffer.from(described);
    zip.writeUInt32LE(0, offset);
    reject(label, zip);
  }
  const compressed = deflateRawSync(files[0].bytes);
  reject("truncated Deflate", archive(replace(0, { method: 8, payload: compressed.subarray(0, -1) })));
  reject("incomplete compressed input consumption", archive(replace(0, {
    method: 8, payload: Buffer.concat([compressed, Buffer.from([0])]),
  })));

  const maxPng = 524_288;
  const maxTotal = 2_097_152;
  const limits = files.map((file, i) => {
    const size = [262_144, maxPng, maxPng, maxPng, maxTotal - 3 * maxPng -
      files.slice(5).reduce((sum, png) => sum + png.bytes.length, 0)][i] ?? file.bytes.length;
    return { ...file, bytes: Buffer.concat([file.bytes, Buffer.alloc(size - file.bytes.length, i === 0 ? 32 : 0)]), method: 8 };
  });
  accept("exact JSON, PNG and aggregate limits", limits);
  const extend = (record, byte = 0) => Buffer.concat([record.bytes, Buffer.from([byte])]);
  reject("actual JSON size sentinel despite declared length", archive(replace(0, {
    bytes: extend(limits[0], 32), size: 1, method: 8,
  })), "E_JSON_TOO_LARGE");
  reject("actual PNG size sentinel", archive(replace(1, { bytes: extend(limits[1]) })), "E_PNG_TOO_LARGE");
  const last = limits.at(-1);
  reject("aggregate size sentinel despite declared length", archive(replace(limits.length - 1, {
    bytes: extend(last), size: last.bytes.length,
  }, limits)), "E_PNG_TOTAL_TOO_LARGE");
  const bomb = archive(replace(1, { bytes: Buffer.alloc(8 * 1024 * 1024), size: 1, method: 8 }));
  expect(bomb.length).toBeLessThan(32 * 1024);
  reject("Deflate bomb", bomb, "E_PNG_TOO_LARGE");

  // Empty, nonfinal Deflate blocks expand the archive without changing the package.
  const plainDeflate = archive(replace(0, { method: 8 }));
  const padding = 16_777_216 - plainDeflate.length;
  const blocks = Buffer.alloc(Math.floor(padding / 5) * 5);
  for (let i = 0; i < blocks.length; i += 5) blocks.writeUInt16LE(0xffff, i + 3);
  const exactArchive = archive(replace(0, { method: 8, payload: Buffer.concat([blocks, compressed]) }), {
    comment: Buffer.alloc(padding % 5),
  });
  expect(exactArchive.length).toBe(16_777_216);
  accept("exact 16 MiB archive with empty Deflate input blocks", files, exactArchive);
  const overLimit = Buffer.alloc(16_777_218);
  reject("archive exceeds 16 MiB, stops at first sentinel", overLimit, invalid, { expectedChecks: 258 });
  reject("cancellation during archive read", overLimit, cancelled, { stopAtCheck: 3 });
  reject("cancellation during inflation", archive(replace(0, { bytes: wideJson, method: 8 })), cancelled, { stopAtCheck: 48 });
  reject("cancellation during private file writes", flat, cancelled, { cancelAfterWrite: true });
  reject("staging rejects the handoff", flat, "E_RIG_STAGE_IO", { rejectHandoff: true });
  writeFileSync(join(scratch, "cases.json"), JSON.stringify(cases));
  return cases.length;
}

describe("iOS layered-rig ZIP import", () => {
  it("connects the ZIP picker and extractor to the host target", () => {
    const store = read(`${host}/LiveCasterSceneStore.swift`);
    expect(store).toContain("@objc(pickLayeredRigZipPackage:resolver:rejecter:)");
    expect(store).toContain("contentType: .zip");
    expect(store).toContain("contentType: .folder");
    expect(store).toContain("NSFileCoordinator(filePresenter: nil)");
    expect(store).toContain("LiveCasterLayeredRigZipExtractor.withExtractedDirectory(");
    expect(read(`${host}/LiveCasterSceneStoreBridge.m`)).toMatch(
      /RCT_EXTERN_METHOD\(pickLayeredRigZipPackage:\(NSArray \*\)retainPackageIds\s+resolver:\(RCTPromiseResolveBlock\)resolve\s+rejecter:\(RCTPromiseRejectBlock\)reject\)/,
    );
    const project = read("ios/MobileLiveCaster.xcodeproj/project.pbxproj");
    expect(project).toMatch(/LiveCasterLayeredRigZipExtractor.swift in Sources \*\/ = \{isa = PBXBuildFile;/);
    expect(project).toMatch(/LiveCasterLayeredRigZipExtractor.swift in Sources \*\/,/);
    expect(project).toMatch(/path = MobileLiveCaster\/LiveCasterLayeredRigZipExtractor.swift;/);
  });

  it.skipIf(process.platform !== "darwin")("validates ZIPs and atomically stages their contents with swiftc", () => {
    const scratch = mkdtempSync(join(tmpdir(), "mlc-layered-rig-zip-"));
    try {
      const count = writeMatrix(scratch);
      const main = join(scratch, "main.swift");
      const executable = join(scratch, "zip-tests");
      const extracts = join(scratch, "extracts");
      mkdirSync(extracts);
      writeFileSync(main, swiftProgram);
      execFileSync("xcrun", [
        "--sdk", "macosx", "swiftc", "-module-cache-path", join(scratch, "modules"),
        `${upload}/BroadcastLayeredRigPackageContract.swift`,
        `${upload}/BroadcastLayeredRigPackageDigest.swift`,
        `${upload}/BroadcastLayeredRigSourcePayload.swift`,
        `${upload}/BroadcastLayeredRigPoseChannel.swift`,
        `${host}/LiveCasterLayeredRigPackageStaging.swift`,
        `${host}/LiveCasterLayeredRigZipExtractor.swift`,
        main, "-o", executable,
      ], { cwd: root, timeout: 45_000, stdio: "pipe" });
      const output = execFileSync(executable, [scratch], { encoding: "utf8", timeout: 14_000 });
      expect(output.trim()).toBe(`Passed ${count} ZIP cases`);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }, 60_000);
});

const swiftProgram = String.raw`
import Darwin
import Foundation

struct TestCase: Decodable {
    let label: String
    let filename: String
    let hash: String?
    let code: String?
    let expectedChecks: Int?
    let stopAtCheck: Int?
    let cancelAfterWrite: Bool?
    let rejectHandoff: Bool?
}

enum TestFailure: Error { case unexpected(String) }

func permissions(_ url: URL) throws -> mode_t {
    var information = stat()
    guard lstat(url.path, &information) == 0 else { throw TestFailure.unexpected(url.path) }
    return information.st_mode & 0o777
}

func check(_ condition: Bool, _ description: String) throws {
    guard condition else { throw TestFailure.unexpected(description) }
}

let fm = FileManager.default
let scratch = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let extracts = scratch.appendingPathComponent("extracts", isDirectory: true)
let cases = try JSONDecoder().decode([TestCase].self, from: Data(contentsOf: scratch.appendingPathComponent("cases.json")))

for (index, test) in cases.enumerated() {
    do {
        let url = scratch.appendingPathComponent(test.filename)
        let assets = scratch.appendingPathComponent("assets-\(index)", isDirectory: true)
        var checks = 0
        var handedOff = false
        do {
            let package = try LiveCasterLayeredRigZipExtractor.withExtractedDirectory(
                archiveURL: url,
                temporaryRoot: extracts,
                shouldContinue: {
                    checks += 1
                    if let stop = test.stopAtCheck { return checks < stop }
                    if test.cancelAfterWrite == true,
                       let contents = try? fm.contentsOfDirectory(atPath: extracts.path),
                       let entry = contents.first,
                       let files = try? fm.contentsOfDirectory(atPath: extracts.appendingPathComponent(entry).path),
                       !files.isEmpty {
                        return false
                    }
                    return true
                }
            ) { directory in
                handedOff = true
                try check(try permissions(directory) == 0o700, "private directory permissions")
                let names = Set(BroadcastLayeredRigPackageDigest.fileNames)
                try check(try Set(fm.contentsOfDirectory(atPath: directory.path)) == names, "canonical loose files")
                for name in names {
                    try check(try permissions(directory.appendingPathComponent(name)) == 0o600, "private file permissions")
                }
                if test.rejectHandoff == true {
                    throw LiveCasterLayeredRigPackageStaging.StagingError(code: LiveCasterLayeredRigPackageStaging.ioCode)
                }
                try fm.createDirectory(at: assets, withIntermediateDirectories: true)
                return try LiveCasterLayeredRigPackageStaging.stage(
                    sourceDirectory: directory, sceneAssetsDirectory: assets, retainPackageIDs: []
                )
            }
            try check(package.packageHash == test.hash && package.packageID == "rig-" + (test.hash ?? ""), "published identity")
            let target = assets.appendingPathComponent("layered-rig-packages").appendingPathComponent(package.packageID)
            try check(fm.fileExists(atPath: target.path), "published directory")
        } catch let error as LiveCasterLayeredRigPackageStaging.StagingError {
            try check(error.code == test.code, "expected \(test.code ?? "success"), got \(error.code)")
            try check(handedOff == (test.rejectHandoff == true), "unexpected staging handoff")
            try check(!fm.fileExists(atPath: assets.path), "rejected ZIP created a publication root")
        }
        try check(try fm.contentsOfDirectory(atPath: extracts.path).isEmpty, "extraction leftovers")
        if let expected = test.expectedChecks {
            try check(checks == expected, "expected \(expected) checks, got \(checks)")
        }
    } catch {
        FileHandle.standardError.write(Data("\(test.label): \(error)\n".utf8))
        exit(1)
    }
}
print("Passed \(cases.count) ZIP cases")
`;
