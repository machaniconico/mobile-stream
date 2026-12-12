// Acceptance tests for the layered-rig package contract v1 (PR 1, R3) — Swift lane.
//
// Run with: node --test scripts/native-ios-layered-rig-package-contract.test.mjs
//
// The Swift contract file is compiled together with a harness (below) by a real `swiftc` and executed.
// A missing swiftc is a FAILURE (never a pass-by-omission): a static grep alone is not evidence of three-language parity.
// The Swift harness reads the shared fixture directly from its single source of truth.
//
// Expected Swift API (ios/MobileLiveCasterBroadcastUpload/BroadcastLayeredRigPackageContract.swift, `import Foundation` only):
//   enum/struct BroadcastLayeredRigPackageContract {
//     static let errorCodes: [String]
//     static let layerIds: [String]
//     enum EntryKind: String { case file, symlink, directory, other }
//     struct Entry { let name: String; let kind: EntryKind; let byteLength: Int64; let head: Data }
//     struct Snapshot { let entries: [Entry]; let rigJson: Data? }
//     struct ValidationResult: Equatable { let ok: Bool; let code: String? }
//     static func validate(_ snapshot: Snapshot) -> ValidationResult
//     static func validateDirectory(atPath path: String) -> ValidationResult
//   }
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync,
  rmSync, symlinkSync, writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE_RELATIVE_PATH = "src/domain/__fixtures__/layered-rig-package-contract.json";
const SWIFT_CONTRACT_RELATIVE_PATH = "ios/MobileLiveCasterBroadcastUpload/BroadcastLayeredRigPackageContract.swift";
const fixturePath = join(repoRoot, FIXTURE_RELATIVE_PATH);
const swiftContractPath = join(repoRoot, SWIFT_CONTRACT_RELATIVE_PATH);
const fixture = JSON.parse(readFileSync(fixturePath, "utf8"));

// ---- build (memoized; any failure fails every test that needs the executable) ----

const scratch = [];
let built;

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: "utf8", cwd: repoRoot, maxBuffer: 64 * 1024 * 1024, ...options });
}

function compileHarness() {
  let swiftcArgs;
  if (process.platform === "darwin") {
    const sdk = run("xcrun", ["--sdk", "macosx", "--show-sdk-path"]);
    const find = run("xcrun", ["--sdk", "macosx", "--find", "swiftc"]);
    assert.ok(sdk.status === 0 && find.status === 0, `swiftc (macOS SDK) is required and was not found: ${sdk.stderr}${find.stderr}`);
    swiftcArgs = ["xcrun", ["--sdk", "macosx", "swiftc", "-sdk", sdk.stdout.trim()]];
  } else {
    const version = run("swiftc", ["--version"]);
    assert.ok(version.status === 0, `swiftc is required and was not found: ${version.error ?? version.stderr}`);
    swiftcArgs = ["swiftc", []];
  }
  assert.ok(existsSync(swiftContractPath), `Missing Swift contract: ${SWIFT_CONTRACT_RELATIVE_PATH}`);
  const directory = mkdtempSync(join(tmpdir(), "mlc-layered-rig-"));
  scratch.push(directory);
  const main = join(directory, "main.swift");
  const executable = join(directory, "layered-rig-contract-harness");
  writeFileSync(main, harness);
  const compile = run(swiftcArgs[0], [...swiftcArgs[1], swiftContractPath, main, "-o", executable]);
  assert.equal(compile.status, 0, `swiftc failed:\n${compile.stdout}\n${compile.stderr}`);
  return executable;
}

function executable() {
  if (!built) {
    try {
      built = { value: compileHarness() };
    } catch (error) {
      built = { error };
    }
  }
  if (built.error) {
    throw built.error;
  }
  return built.value;
}

function harnessRun(args, options = {}) {
  const result = run(executable(), args, options);
  return result;
}

function lines(result, tag) {
  return result.stdout.split("\n").filter((line) => line.startsWith(`${tag}\t`)).map((line) => line.split("\t"));
}

function caseCode(id) {
  const result = harnessRun(["case", fixturePath, id]);
  assert.equal(result.status, 0, `harness crashed on ${id} (status ${result.status}, signal ${result.signal}):\n${result.stderr}`);
  const [row] = lines(result, "CASE");
  assert.ok(row, `no result for ${id}:\n${result.stdout}`);
  assert.equal(row[1], id);
  return row[2];
}

// ---- adapter helpers ----

function withPackage(action) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "mlc-layered-rig-pkg-")));
  scratch.push(base);
  try {
    const directory = join(base, "package");
    const made = harnessRun(["mkpkg", fixturePath, directory]);
    assert.equal(made.status, 0, `mkpkg failed:\n${made.stderr}`);
    action(directory, base);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

function adapterCode(path, timeoutMs) {
  const result = harnessRun(["dir", path], timeoutMs ? { timeout: timeoutMs, killSignal: "SIGKILL" } : {});
  assert.notEqual(result.error?.code, "ETIMEDOUT", `validateDirectory blocked for more than ${timeoutMs} ms`);
  assert.equal(result.status, 0, `harness crashed (status ${result.status}, signal ${result.signal}):\n${result.stderr}`);
  const [row] = lines(result, "DIR");
  assert.ok(row, `no result:\n${result.stdout}`);
  return row[1];
}

after(() => {
  for (const directory of scratch) {
    rmSync(directory, { recursive: true, force: true });
  }
});

// ---- tests ----

describe("layered rig package contract (Swift)", () => {
  for (const testCase of fixture.cases) {
    it(`swift fixture: ${testCase.id}`, () => {
      assert.equal(caseCode(testCase.id), testCase.expect);
    });
  }

  it("code table matches fixture.codes in rank order", () => {
    assert.equal(fixture.fixtureVersion, 1);
    assert.equal(fixture.codes.length, 42);
    const result = harnessRun(["meta"]);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(lines(result, "CODE").map((row) => row[1]), fixture.codes);
  });

  it("layer ids match fixture.layerIds", () => {
    assert.equal(fixture.layerIds.length, 20);
    const result = harnessRun(["meta"]);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(lines(result, "LAYER").map((row) => row[1]), fixture.layerIds);
  });

  it("runs every fixture case", () => {
    const ids = fixture.cases.map((testCase) => testCase.id);
    assert.equal(new Set(ids).size, ids.length, "duplicate fixture case ids");
    const result = harnessRun(["all", fixturePath]);
    assert.equal(result.status, 0, `harness crashed (status ${result.status}, signal ${result.signal}):\n${result.stderr}`);
    const rows = lines(result, "CASE");
    assert.equal(rows.length, fixture.cases.length);
    const mismatches = fixture.cases
      .map((testCase, index) => ({ testCase, row: rows[index] }))
      .filter(({ testCase, row }) => row[1] !== testCase.id || row[2] !== testCase.expect)
      .map(({ testCase, row }) => `${testCase.id}: expected ${testCase.expect}, got ${row[2]}`);
    assert.deepEqual(mismatches, []);
  });

  it("never throws on truncated rig.json", () => {
    const result = harnessRun(["truncated", fixturePath]);
    assert.equal(result.status, 0, `harness crashed (status ${result.status}, signal ${result.signal}):\n${result.stderr}`);
    const [full] = lines(result, "FULL");
    assert.ok(full, "missing FULL line");
    const fullLength = Number(full[1]);
    const rows = lines(result, "TRUNC");
    assert.equal(rows.length, Math.ceil(fullLength / 97));
    assert.ok(rows.length > 1);
    const known = new Set(fixture.codes);
    rows.forEach((row, index) => {
      assert.equal(Number(row[1]), index * 97);
      assert.notEqual(row[2], "OK", `prefix length ${row[1]} must not be OK`);
      assert.ok(known.has(row[2]), `prefix length ${row[1]} returned unknown code ${row[2]}`);
    });
  });

  it("adapter: valid directory → OK", () => {
    withPackage((directory) => assert.equal(adapterCode(directory), "OK"));
  });

  it("adapter: symlinked texture → E_FS_SYMLINK", () => {
    withPackage((directory, base) => {
      const target = join(base, "linked-target.png");
      renameSync(join(directory, "face.png"), target);
      symlinkSync(target, join(directory, "face.png"));
      assert.equal(adapterCode(directory), "E_FS_SYMLINK");
    });
  });

  it("adapter: symlinked rig.json → E_FS_SYMLINK", () => {
    withPackage((directory, base) => {
      const target = join(base, "linked-rig.json");
      renameSync(join(directory, "rig.json"), target);
      symlinkSync(target, join(directory, "rig.json"));
      assert.equal(adapterCode(directory), "E_FS_SYMLINK");
    });
  });

  it("adapter: root is symlink → E_FS_ROOT_INVALID", () => {
    withPackage((directory, base) => {
      const link = join(base, "root-link");
      symlinkSync(directory, link);
      assert.ok(lstatSync(link).isSymbolicLink());
      assert.equal(adapterCode(link), "E_FS_ROOT_INVALID");
    });
  });

  it("adapter: root missing → E_FS_ROOT_INVALID", () => {
    withPackage((directory, base) => {
      assert.equal(adapterCode(join(base, "does-not-exist")), "E_FS_ROOT_INVALID");
    });
  });

  it("adapter: directory named face.png → E_FS_NOT_REGULAR", () => {
    withPackage((directory) => {
      rmSync(join(directory, "face.png"));
      mkdirSync(join(directory, "face.png"));
      assert.equal(adapterCode(directory), "E_FS_NOT_REGULAR");
    });
  });

  it("adapter: fifo → E_FS_NOT_REGULAR", () => {
    withPackage((directory) => {
      rmSync(join(directory, "face.png"));
      const mkfifo = run("mkfifo", [join(directory, "face.png")]);
      assert.equal(mkfifo.status, 0, `mkfifo must be available to run this test: ${mkfifo.stderr}`);
      assert.equal(adapterCode(directory, 5000), "E_FS_NOT_REGULAR");
    });
  });

  it("adapter: extra file → E_FS_UNEXPECTED_ENTRY", () => {
    withPackage((directory) => {
      writeFileSync(join(directory, "extra.txt"), "x");
      assert.equal(adapterCode(directory), "E_FS_UNEXPECTED_ENTRY");
    });
  });

  it("adapter: oversize rig.json → E_JSON_TOO_LARGE", () => {
    withPackage((directory) => {
      const rig = readFileSync(join(directory, "rig.json"));
      const oversize = Buffer.alloc(262145, 0x20);
      rig.copy(oversize);
      writeFileSync(join(directory, "rig.json"), oversize);
      assert.equal(adapterCode(directory), "E_JSON_TOO_LARGE");
    });
  });

  it("adapter: real IHDR mismatch → E_PNG_IHDR_MISMATCH", () => {
    withPackage((directory) => {
      const face = readFileSync(join(directory, "face.png"));
      face[19] = (face[19] + 1) & 0xff; // IHDR width low byte (bytes 16..19, big endian)
      writeFileSync(join(directory, "face.png"), face);
      assert.equal(adapterCode(directory), "E_PNG_IHDR_MISMATCH");
    });
  });

  it("module has no forbidden imports", () => {
    assert.ok(existsSync(swiftContractPath), `Missing Swift contract: ${SWIFT_CONTRACT_RELATIVE_PATH}`);
    const source = readFileSync(swiftContractPath, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    const imports = [...source.matchAll(/^\s*(?:@\w+(?:\([^)]*\))?\s+)*import\s+(?:(?:struct|class|enum|protocol|func|var|let|typealias)\s+)?([A-Za-z_][\w.]*)/gm)]
      .map((match) => match[1].split(".")[0]);
    assert.deepEqual([...new Set(imports)], ["Foundation"], "only `import Foundation` is allowed");
  });

  it("fixture is read from its single source", () => {
    assert.ok(readFileSync(fileURLToPath(import.meta.url), "utf8").includes(FIXTURE_RELATIVE_PATH));
    assert.ok(readdirSync(dirname(fixturePath)).includes("layered-rig-package-contract.json"));
  });
});

// ---- Swift harness (compiled with the contract; reads the shared fixture directly) ----

const harness = String.raw`
import Foundation

typealias Contract = BroadcastLayeredRigPackageContract

func die(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(2)
}

enum J {
    case obj([(String, J)])
    case arr([J])
    case str(String)
    case num(String)
    case bool(Bool)
    case null
}

struct JsonParser {
    let s: [Unicode.Scalar]
    var i = 0

    init(_ text: String) { s = Array(text.unicodeScalars) }

    mutating func ws() {
        while i < s.count, s[i] == " " || s[i] == "\t" || s[i] == "\n" || s[i] == "\r" { i += 1 }
    }

    mutating func parse() -> J {
        let v = value()
        ws()
        if i != s.count { die("trailing characters in fixture") }
        return v
    }

    mutating func value() -> J {
        ws()
        switch s[i] {
        case "{": return obj()
        case "[": return arr()
        case "\"": return .str(string())
        case "t": i += 4; return .bool(true)
        case "f": i += 5; return .bool(false)
        case "n": i += 4; return .null
        default: return number()
        }
    }

    mutating func obj() -> J {
        i += 1
        var members: [(String, J)] = []
        ws()
        if s[i] == "}" { i += 1; return .obj(members) }
        while true {
            ws()
            let key = string()
            ws()
            if s[i] != ":" { die("expected colon") }
            i += 1
            members.append((key, value()))
            ws()
            if s[i] == "," { i += 1; continue }
            if s[i] == "}" { i += 1; return .obj(members) }
            die("malformed object in fixture")
        }
    }

    mutating func arr() -> J {
        i += 1
        var items: [J] = []
        ws()
        if s[i] == "]" { i += 1; return .arr(items) }
        while true {
            items.append(value())
            ws()
            if s[i] == "," { i += 1; continue }
            if s[i] == "]" { i += 1; return .arr(items) }
            die("malformed array in fixture")
        }
    }

    mutating func string() -> String {
        if s[i] != "\"" { die("expected string") }
        i += 1
        var out = String.UnicodeScalarView()
        while true {
            let c = s[i]
            i += 1
            if c == "\"" { return String(out) }
            if c != "\\" { out.append(c); continue }
            let e = s[i]
            i += 1
            switch e {
            case "\"": out.append("\"")
            case "\\": out.append("\\")
            case "/": out.append("/")
            case "b": out.append("\u{08}")
            case "f": out.append("\u{0C}")
            case "n": out.append("\n")
            case "r": out.append("\r")
            case "t": out.append("\t")
            case "u":
                var digits = String.UnicodeScalarView()
                digits.append(contentsOf: s[i..<(i + 4)])
                guard let code = UInt32(String(digits), radix: 16), let scalar = Unicode.Scalar(code) else {
                    die("unsupported unicode escape in fixture")
                }
                out.append(scalar)
                i += 4
            default: die("bad escape in fixture")
            }
        }
    }

    mutating func number() -> J {
        let start = i
        while i < s.count, ("0"..."9").contains(s[i]) || s[i] == "-" || s[i] == "+" || s[i] == "." || s[i] == "e" || s[i] == "E" { i += 1 }
        if i == start { die("unexpected token in fixture") }
        var token = String.UnicodeScalarView()
        token.append(contentsOf: s[start..<i])
        return .num(String(token))
    }
}

func writeString(_ value: String, _ out: inout [UInt8]) {
    out.append(0x22)
    for scalar in value.unicodeScalars {
        switch scalar {
        case "\"": out.append(contentsOf: Array("\\\"".utf8))
        case "\\": out.append(contentsOf: Array("\\\\".utf8))
        case "\n": out.append(contentsOf: Array("\\n".utf8))
        case "\r": out.append(contentsOf: Array("\\r".utf8))
        case "\t": out.append(contentsOf: Array("\\t".utf8))
        case "\u{08}": out.append(contentsOf: Array("\\b".utf8))
        case "\u{0C}": out.append(contentsOf: Array("\\f".utf8))
        default:
            if scalar.value < 0x20 {
                out.append(contentsOf: Array(String(format: "\\u%04x", scalar.value).utf8))
            } else {
                out.append(contentsOf: Array(String(scalar).utf8))
            }
        }
    }
    out.append(0x22)
}

func write(_ j: J, _ out: inout [UInt8]) {
    switch j {
    case .obj(let members):
        out.append(0x7b)
        for (n, member) in members.enumerated() {
            if n > 0 { out.append(0x2c) }
            writeString(member.0, &out)
            out.append(0x3a)
            write(member.1, &out)
        }
        out.append(0x7d)
    case .arr(let items):
        out.append(0x5b)
        for (n, item) in items.enumerated() {
            if n > 0 { out.append(0x2c) }
            write(item, &out)
        }
        out.append(0x5d)
    case .str(let value): writeString(value, &out)
    case .num(let raw): out.append(contentsOf: Array(raw.utf8))
    case .bool(let value): out.append(contentsOf: Array((value ? "true" : "false").utf8))
    case .null: out.append(contentsOf: Array("null".utf8))
    }
}

func get(_ j: J, _ key: String) -> J? {
    if case .obj(let members) = j { return members.first { $0.0 == key }?.1 }
    return nil
}

func str(_ j: J?) -> String {
    if case .str(let value)? = j { return value }
    die("expected string")
}

func int64(_ j: J?) -> Int64 {
    if case .num(let raw)? = j, let value = Int64(raw) { return value }
    die("expected integer")
}

func items(_ j: J?) -> [J] {
    if case .arr(let value)? = j { return value }
    return []
}

func applyOp(_ node: J, path: ArraySlice<J>, op: String, value: J?) -> J {
    guard let key = path.first else { die("empty path") }
    let rest = path.dropFirst()
    switch node {
    case .obj(var members):
        guard case .str(let name) = key else { die("object key must be a string") }
        let index = members.firstIndex { $0.0 == name }
        if rest.isEmpty {
            if op == "set" {
                if let index = index { members[index].1 = value! } else { members.append((name, value!)) }
            } else if let index = index {
                members.remove(at: index)
            }
        } else {
            guard let index = index else { die("missing path component \(name)") }
            members[index].1 = applyOp(members[index].1, path: rest, op: op, value: value)
        }
        return .obj(members)
    case .arr(var elements):
        guard case .num(let raw) = key, let index = Int(raw), index >= 0, index < elements.count else { die("bad array index") }
        if rest.isEmpty {
            if op == "set" { elements[index] = value! } else { elements.remove(at: index) }
        } else {
            elements[index] = applyOp(elements[index], path: rest, op: op, value: value)
        }
        return .arr(elements)
    default:
        die("cannot descend into scalar")
    }
}

func hexData(_ hex: String) -> Data {
    var data = Data()
    var iterator = hex.makeIterator()
    while let high = iterator.next(), let low = iterator.next() {
        guard let byte = UInt8(String([high, low]), radix: 16) else { die("bad hex") }
        data.append(byte)
    }
    return data
}

struct Row {
    var name: String
    var kind: String
    var byteLength: Int64
    var headHex: String

    init(_ j: J) {
        name = str(get(j, "name"))
        kind = str(get(j, "kind"))
        byteLength = int64(get(j, "byteLength"))
        headHex = str(get(j, "headHex"))
    }

    var entry: Contract.Entry {
        guard let parsedKind = Contract.EntryKind(rawValue: kind) else { die("unknown kind \(kind)") }
        return Contract.Entry(name: name, kind: parsedKind, byteLength: byteLength, head: hexData(headHex))
    }
}

guard CommandLine.arguments.count >= 2 else { die("usage: harness <mode> ...") }
let mode = CommandLine.arguments[1]

func loadFixture(_ path: String) -> J {
    guard let data = FileManager.default.contents(atPath: path), let text = String(data: data, encoding: .utf8) else {
        die("cannot read fixture \(path)")
    }
    var parser = JsonParser(text)
    return parser.parse()
}

func describe(_ result: Contract.ValidationResult) -> String {
    if result.ok { return result.code == nil ? "OK" : "INCONSISTENT_OK_WITH_CODE" }
    return result.code ?? "INCONSISTENT_NOT_OK_WITHOUT_CODE"
}

func rigBytes(_ testCase: J, baseRig: J) -> [UInt8] {
    var bytes: [UInt8]
    if let hex = get(testCase, "rigHex") {
        bytes = [UInt8](hexData(str(hex)))
    } else if let text = get(testCase, "rigText") {
        bytes = Array(str(text).utf8)
    } else {
        var rig = baseRig
        for op in items(get(testCase, "rigOps")) {
            guard case .arr(let path)? = get(op, "path") else { die("rig op without path") }
            rig = applyOp(rig, path: path[...], op: str(get(op, "op")), value: get(op, "value"))
        }
        var out: [UInt8] = []
        write(rig, &out)
        bytes = out
    }
    if let pad = get(testCase, "rigPadToBytes") {
        let target = Int(int64(pad))
        if bytes.count < target { bytes += [UInt8](repeating: 0x20, count: target - bytes.count) }
    }
    return bytes
}

func rows(_ testCase: J, baseEntries: [Row], rigLength: Int) -> [Row] {
    var result = baseEntries
    for op in items(get(testCase, "entryOps")) {
        let name = str(get(op, "name"))
        switch str(get(op, "op")) {
        case "set":
            guard let index = result.firstIndex(where: { $0.name == name }) else { die("set: no entry \(name)") }
            let value = get(op, "value")
            switch str(get(op, "field")) {
            case "name": result[index].name = str(value)
            case "kind": result[index].kind = str(value)
            case "byteLength": result[index].byteLength = int64(value)
            case "headHex": result[index].headHex = str(value)
            default: die("unknown entry field")
            }
        case "remove":
            guard let index = result.firstIndex(where: { $0.name == name }) else { die("remove: no entry \(name)") }
            result.remove(at: index)
        case "add":
            guard let entry = get(op, "entry") else { die("add without entry") }
            result.append(Row(entry))
        default: die("unknown entry op")
        }
    }
    for index in result.indices where result[index].name == "rig.json" { result[index].byteLength = Int64(rigLength) }
    return result
}

struct Fixture {
    let root: J
    let baseRig: J
    let baseEntries: [Row]
    let cases: [J]

    init(path: String) {
        root = loadFixture(path)
        guard let base = get(root, "base"), let rig = get(base, "rig") else { die("fixture.base.rig missing") }
        baseRig = rig
        baseEntries = items(get(base, "entries")).map { Row($0) }
        cases = items(get(root, "cases"))
    }

    func snapshot(_ testCase: J) -> Contract.Snapshot {
        let bytes = rigBytes(testCase, baseRig: baseRig)
        let entries = rows(testCase, baseEntries: baseEntries, rigLength: bytes.count).map { $0.entry }
        return Contract.Snapshot(entries: entries, rigJson: Data(bytes))
    }

    func findCase(_ id: String) -> J {
        guard let found = cases.first(where: { str(get($0, "id")) == id }) else { die("no case \(id)") }
        return found
    }
}

switch mode {
case "meta":
    for code in Contract.errorCodes { print("CODE\t\(code)") }
    for id in Contract.layerIds { print("LAYER\t\(id)") }
case "case":
    let fixture = Fixture(path: CommandLine.arguments[2])
    let testCase = fixture.findCase(CommandLine.arguments[3])
    print("CASE\t\(CommandLine.arguments[3])\t\(describe(Contract.validate(fixture.snapshot(testCase))))")
case "all":
    let fixture = Fixture(path: CommandLine.arguments[2])
    for testCase in fixture.cases {
        print("CASE\t\(str(get(testCase, "id")))\t\(describe(Contract.validate(fixture.snapshot(testCase))))")
    }
case "truncated":
    let fixture = Fixture(path: CommandLine.arguments[2])
    let base = fixture.findCase("ok-base")
    let full = rigBytes(base, baseRig: fixture.baseRig)
    print("FULL\t\(full.count)")
    var length = 0
    while length < full.count {
        let prefix = Array(full[0..<length])
        let entries = rows(base, baseEntries: fixture.baseEntries, rigLength: prefix.count).map { $0.entry }
        let result = Contract.validate(Contract.Snapshot(entries: entries, rigJson: Data(prefix)))
        print("TRUNC\t\(length)\t\(describe(result))")
        length += 97
    }
case "mkpkg":
    let fixture = Fixture(path: CommandLine.arguments[2])
    let directory = CommandLine.arguments[3]
    try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: false)
    let rig = rigBytes(fixture.findCase("ok-base"), baseRig: fixture.baseRig)
    try Data(rig).write(to: URL(fileURLWithPath: directory + "/rig.json"))
    for row in fixture.baseEntries where row.name != "rig.json" {
        try hexData(row.headHex).write(to: URL(fileURLWithPath: directory + "/" + row.name))
    }
case "dir":
    print("DIR\t\(describe(Contract.validateDirectory(atPath: CommandLine.arguments[2])))")
default:
    die("unknown mode \(mode)")
}
`;
