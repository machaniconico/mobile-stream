import { existsSync, readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import fixtureJson from "./__fixtures__/layered-rig-package-contract.json";
import {
  LAYERED_RIG_ERROR_CODES,
  LAYERED_RIG_LAYER_IDS,
  validateLayeredRigPackage
} from "./layeredRigPackageContract";

// Acceptance tests for the layered-rig package contract v1 (PR 1, R3).
// The shared fixture is the single source of truth for TypeScript, Kotlin and Swift.

type Snapshot = Parameters<typeof validateLayeredRigPackage>[0];

type RigOp = { op: "set" | "remove"; path: (string | number)[]; value?: unknown };
type EntryOp = {
  op: "set" | "remove" | "add";
  name: string;
  field?: string;
  value?: unknown;
  entry?: FixtureEntry;
};
type FixtureEntry = { name: string; kind: string; byteLength: number; headHex: string };
type FixtureCase = {
  id: string;
  expect: string;
  rigOps?: RigOp[];
  rigText?: string;
  rigHex?: string;
  rigPadToBytes?: number;
  entryOps?: EntryOp[];
};
type Fixture = {
  fixtureVersion: number;
  layerIds: string[];
  codes: string[];
  base: { rig: unknown; entries: FixtureEntry[] };
  cases: FixtureCase[];
};

const fixture = fixtureJson as unknown as Fixture;
const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const FIXTURE_RELATIVE_PATH = "src/domain/__fixtures__/layered-rig-package-contract.json";

const hexToBytes = (hex: string) => Uint8Array.from(Buffer.from(hex, "hex"));

function applyRigOps(rig: unknown, ops: RigOp[] | undefined) {
  for (const op of ops ?? []) {
    let node = rig as Record<string | number, unknown>;
    for (const key of op.path.slice(0, -1)) {
      node = node[key] as Record<string | number, unknown>;
    }
    const last = op.path[op.path.length - 1];
    if (op.op === "set") {
      node[last] = structuredClone(op.value);
    } else if (Array.isArray(node)) {
      node.splice(last as number, 1);
    } else {
      delete node[last];
    }
  }
}

function buildRigBytes(testCase: FixtureCase): Uint8Array {
  let bytes: Uint8Array;
  if (testCase.rigHex !== undefined) {
    bytes = hexToBytes(testCase.rigHex);
  } else if (testCase.rigText !== undefined) {
    bytes = new TextEncoder().encode(testCase.rigText);
  } else {
    const rig = structuredClone(fixture.base.rig);
    applyRigOps(rig, testCase.rigOps);
    bytes = new TextEncoder().encode(JSON.stringify(rig));
  }
  if (testCase.rigPadToBytes !== undefined && bytes.length < testCase.rigPadToBytes) {
    const padded = new Uint8Array(testCase.rigPadToBytes);
    padded.set(bytes);
    padded.fill(0x20, bytes.length);
    bytes = padded;
  }
  return bytes;
}

function buildSnapshot(testCase: FixtureCase): Snapshot {
  const rigBytes = buildRigBytes(testCase);
  const entries = structuredClone(fixture.base.entries) as unknown as Record<string, unknown>[];
  for (const op of testCase.entryOps ?? []) {
    const index = entries.findIndex((entry) => entry.name === op.name);
    if (op.op === "set") {
      entries[index][op.field as string] = op.value;
    } else if (op.op === "remove") {
      entries.splice(index, 1);
    } else {
      entries.push(structuredClone(op.entry) as unknown as Record<string, unknown>);
    }
  }
  for (const entry of entries) {
    if (entry.name === "rig.json") {
      entry.byteLength = rigBytes.length;
    }
  }
  return {
    entries: entries.map((entry) => ({
      name: entry.name as string,
      kind: entry.kind as string,
      byteLength: entry.byteLength as number,
      head: hexToBytes(entry.headHex as string)
    })),
    rigJson: rigBytes
  } as unknown as Snapshot;
}

function codeOf(snapshot: Snapshot): string {
  const result = validateLayeredRigPackage(snapshot) as { ok: boolean; code?: string };
  return result.ok ? "OK" : (result.code as string);
}

const REQUIRED_CASE_IDS: Record<string, string[]> = {
  "AC-1": ["ok-base", "ok-draworder-permuted", "ok-layers-permuted", "ok-number-forms"],
  "AC-2": [
    "ok-json-262144B", "ok-png-524288B", "ok-png-total-2097152B", "ok-rect-1x1", "ok-rect-512x512",
    "ok-rect-touching-canvas-edge", "ok-texels-total-1048576", "ok-vertices-3", "ok-vertices-2048",
    "ok-vertices-total-8192", "ok-triangles-1", "ok-triangles-2048", "ok-triangles-total-8192",
    "ok-neck-face-16", "ok-lashdrop-0", "ok-weight-depth-0-and-1", "ok-source-64-bytes",
    "ok-near-degenerate-nonzero-area"
  ],
  "AC-3": [
    "fs-name-dotdot", "fs-name-slash", "fs-name-backslash", "fs-name-nul", "fs-name-empty",
    "fs-extra-file", "fs-extra-dsstore", "fs-case-variant-Face.png", "fs-duplicate-name",
    "fs-symlink-rig-json", "fs-symlink-texture", "fs-directory-as-texture", "fs-other-as-texture",
    "fs-missing-rig-json", "fs-missing-texture"
  ],
  "AC-4": ["size-json-262145B", "size-png-524289B", "size-png-total-2097153B"],
  "AC-5": [
    "json-bom", "json-invalid-utf8", "json-empty", "json-trailing-comma", "json-comment", "json-nan-literal",
    "json-trailing-garbage", "json-lone-surrogate-escape", "json-depth-9", "json-depth-8-passes-lexical",
    "json-dup-key-root", "json-dup-key-nested", "json-dup-key-escaped", "json-number-1e999",
    "json-number-neg-1e999", "json-dup-then-syntax", "json-syntax-then-dup"
  ],
  "AC-6": [
    "schema-version-missing", "schema-version-2", "schema-version-string-1", "schema-version-1.5",
    "schema-unknown-key-root", "schema-unknown-key-anchors", "schema-unknown-key-eyes",
    "schema-unknown-key-eye", "schema-unknown-key-layer", "schema-unknown-key-rect",
    ...["width", "height", "anchors", "drawOrder", "layers"].map((key) => `schema-missing-root-${key}`),
    ...["face", "neck", "mouth", "eyes", "eyes-L", "eyes-R", "lashLine", "lashDrop"].map(
      (key) => `schema-missing-anchor-${key}`
    ),
    ...["id", "source", "side", "texture", "rect", "headWeight", "depth", "vertices", "triangles"].map(
      (key) => `schema-missing-layer-${key}`
    ),
    ...["x", "y", "width", "height"].map((key) => `schema-missing-rect-${key}`),
    "schema-root-array", "schema-type-width-string", "schema-type-point-length-1",
    "schema-type-point-length-3", "schema-type-rect-x-fraction", "schema-type-rect-int-overflow",
    "schema-type-side-number", "schema-type-headWeight-null", "schema-type-vertices-contains-string",
    "schema-type-triangles-fraction", "schema-type-layers-object", "schema-type-draworder-element-number"
  ],
  "AC-7": [
    "canvas-width-767", "canvas-height-769", "anchor-face-x-neg", "anchor-mouth-y-768.5",
    "anchor-lashline-out", "anchor-neck-face-15.999", "anchor-neck-above-face", "anchor-lashdrop-neg",
    "anchor-lashdrop-769", "draworder-19", "draworder-21", "draworder-duplicate", "draworder-unknown-id",
    "layers-19", "layers-21", "layers-duplicate-id", "layers-unknown-id", "side-L-on-R-id",
    "side-null-on-sided-id", "side-L-on-center-id", "side-lowercase", "texture-other-id", "texture-dotdot",
    "texture-absolute", "texture-uppercase-ext", "source-empty", "source-65-bytes", "source-control-char",
    "rect-width-0", "rect-height-513", "rect-width-neg", "rect-x-neg", "rect-right-769", "rect-bottom-769",
    "texels-total-1048577", "headweight-neg", "headweight-over-1", "depth-neg", "depth-over-1",
    "vertices-empty", "vertices-odd-length", "vertices-2", "vertices-2049", "vertices-total-8193",
    "vertex-x-neg", "vertex-y-768.5", "triangles-empty", "triangles-length-4", "triangles-2049",
    "triangles-total-8193", "triangle-index-eq-vertex-count", "triangle-index-neg",
    "degenerate-repeated-index", "degenerate-collinear", "degenerate-coincident-vertices-fma"
  ],
  "AC-8": [
    "png-zero-bytes", "png-head-short-32B", "png-bad-signature", "png-jpeg-renamed",
    "png-first-chunk-not-ihdr", "png-ihdr-length-not-13", "png-ihdr-width-mismatch",
    "png-ihdr-height-mismatch", "png-ihdr-swapped-wh", "png-ihdr-zero", "png-ihdr-width-0x80000200"
  ],
  "AC-9": [
    "prio-symlink-and-oversize", "prio-unexpected-symlink-entry", "prio-oversize-json-and-syntax",
    "prio-png-too-large-and-bad-json", "prio-version-2-and-unknown-key", "prio-unknown-and-missing",
    "prio-type-and-semantic", "prio-canvas-and-rect", "prio-later-layer-higher-rank",
    "prio-semantic-and-png-header", "prio-png-header-and-mismatch"
  ]
};

const REQUIRED_EXPECTATIONS: Record<string, string> = {
  "json-depth-8-passes-lexical": "E_SCHEMA_TYPE",
  "prio-symlink-and-oversize": "E_FS_SYMLINK",
  "prio-unexpected-symlink-entry": "E_FS_UNEXPECTED_ENTRY",
  "prio-oversize-json-and-syntax": "E_JSON_TOO_LARGE",
  "prio-png-too-large-and-bad-json": "E_PNG_TOO_LARGE",
  "prio-version-2-and-unknown-key": "E_SCHEMA_VERSION",
  "prio-unknown-and-missing": "E_SCHEMA_UNKNOWN_KEY",
  "prio-type-and-semantic": "E_SCHEMA_TYPE",
  "prio-canvas-and-rect": "E_CANVAS_SIZE",
  "prio-later-layer-higher-rank": "E_RECT_SIZE",
  "prio-semantic-and-png-header": "E_TRIANGLE_DEGENERATE",
  "prio-png-header-and-mismatch": "E_PNG_HEADER",
  "json-dup-then-syntax": "E_JSON_DUPLICATE_KEY",
  "json-syntax-then-dup": "E_JSON_SYNTAX",
  "degenerate-coincident-vertices-fma": "E_TRIANGLE_DEGENERATE",
  "png-ihdr-width-0x80000200": "E_PNG_IHDR_MISMATCH"
};

function findFilesNamed(directory: string, fileName: string, found: string[] = []): string[] {
  const ignoredDirectories = new Set(["node_modules", ".git", ".gradle", "build", "dist", "Pods", ".omc", ".claude"]);
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!ignoredDirectories.has(entry.name)) {
        findFilesNamed(join(directory, entry.name), fileName, found);
      }
    } else if (entry.name === fileName) {
      found.push(join(directory, entry.name));
    }
  }
  return found;
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

describe("layered rig package contract (TypeScript)", () => {
  for (const testCase of fixture.cases) {
    it(`fixture: ${testCase.id}`, () => {
      expect(codeOf(buildSnapshot(testCase))).toBe(testCase.expect);
    });
  }

  it("code table matches fixture.codes in rank order", () => {
    expect(fixture.fixtureVersion).toBe(1);
    expect(fixture.codes).toHaveLength(42);
    expect([...LAYERED_RIG_ERROR_CODES]).toEqual(fixture.codes);
  });

  it("layer ids match fixture.layerIds", () => {
    expect(fixture.layerIds).toHaveLength(20);
    expect([...LAYERED_RIG_LAYER_IDS]).toEqual(fixture.layerIds);
  });

  it("runs every fixture case", () => {
    const ids = fixture.cases.map((testCase) => testCase.id);
    expect(new Set(ids).size).toBe(ids.length);
    let executed = 0;
    const mismatches: string[] = [];
    for (const testCase of fixture.cases) {
      const actual = codeOf(buildSnapshot(testCase));
      executed += 1;
      if (actual !== testCase.expect) {
        mismatches.push(`${testCase.id}: expected ${testCase.expect}, got ${actual}`);
      }
    }
    expect(executed).toBe(fixture.cases.length);
    expect(mismatches).toEqual([]);
  });

  it("fixture includes every case required by the SPEC", () => {
    const ids = new Set(fixture.cases.map((testCase) => testCase.id));
    const missing = Object.entries(REQUIRED_CASE_IDS).flatMap(([ac, required]) =>
      required.filter((id) => !ids.has(id)).map((id) => `${ac}:${id}`)
    );
    expect(missing).toEqual([]);
    for (const id of REQUIRED_CASE_IDS["AC-1"].concat(REQUIRED_CASE_IDS["AC-2"])) {
      expect(fixture.cases.find((testCase) => testCase.id === id)?.expect).toBe("OK");
    }
    for (const [id, expected] of Object.entries(REQUIRED_EXPECTATIONS)) {
      expect(fixture.cases.find((testCase) => testCase.id === id)?.expect).toBe(expected);
    }
  });

  it("every code has a rejecting fixture case", () => {
    const expected = new Set(fixture.cases.map((testCase) => testCase.expect));
    const uncovered = fixture.codes.slice(1).filter((code) => !expected.has(code));
    expect(uncovered).toEqual([]);
  });

  it("fixture is the single source", () => {
    const found = findFilesNamed(repoRoot, "layered-rig-package-contract.json").map((path) =>
      relative(repoRoot, path).split("\\").join("/")
    );
    expect(found).toEqual([FIXTURE_RELATIVE_PATH]);
    const kotlinTest = join(
      repoRoot,
      "android/app/src/test/java/com/mobilelivecaster/streaming/LayeredRigPackageContractTest.kt"
    );
    const swiftTest = join(repoRoot, "scripts/native-ios-layered-rig-package-contract.test.mjs");
    for (const path of [kotlinTest, swiftTest]) {
      expect(existsSync(path)).toBe(true);
      expect(readFileSync(path, "utf8")).toContain(FIXTURE_RELATIVE_PATH);
    }
  });

  it("never throws on truncated rig.json", () => {
    const base = fixture.cases.find((testCase) => testCase.id === "ok-base") as FixtureCase;
    const full = buildRigBytes(base);
    const known = new Set(fixture.codes);
    let checked = 0;
    for (let length = 0; length < full.length; length += 97) {
      const prefix = full.slice(0, length);
      const snapshot = buildSnapshot({ id: `prefix-${length}`, expect: "", rigHex: Buffer.from(prefix).toString("hex") });
      const code = codeOf(snapshot);
      expect(code, `prefix length ${length}`).not.toBe("OK");
      expect(known.has(code), `prefix length ${length}: ${code}`).toBe(true);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(1);
  });

  it("module has no forbidden imports", () => {
    const source = stripComments(readFileSync(join(repoRoot, "src/domain/layeredRigPackageContract.ts"), "utf8"));
    const specifiers = [
      ...source.matchAll(/\bfrom\s*["']([^"']+)["']/g),
      ...source.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g),
      ...source.matchAll(/\brequire\s*\(\s*["']([^"']+)["']\s*\)/g),
      ...source.matchAll(/^\s*import\s+["']([^"']+)["']/gm)
    ].map((match) => match[1]);
    const builtins = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));
    const forbidden = specifiers.filter(
      (specifier) => specifier.startsWith("node:") || builtins.has(specifier) || specifier === "fs" || specifier.startsWith("fs/")
    );
    expect(forbidden).toEqual([]);
    expect(source).not.toMatch(/\bprocess\./);
  });
});
