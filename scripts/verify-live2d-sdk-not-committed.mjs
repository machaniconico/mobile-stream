import { execFileSync } from "node:child_process";
import { closeSync, constants, lstatSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";

const maxTextBytes = 1_000_000;
const coreBasename = /^(?:libLive2DCubismCore|Live2DCubismCore\b)/i;
const sdkDirectory = /^(?:CubismSdkForNative|CubismNativeFramework$|Live2DCubismCore\.(?:xcframework|framework)$)/i;
const modelAsset = /\.(?:moc3|(?:model|physics|exp|motion|pose|cdi|userdata)3\.json)$/i;
const licenseMarkers = ["Proprietary", "Open"].map((kind) => `Live2D ${kind} Software License`);
const asciiLicenseHeader = new RegExp(licenseMarkers.join("|"), "i");
const utf16LicenseHeaders = ["utf-16le", "utf-16be"].map((encoding) => {
  const markers = licenseMarkers.map((marker) => {
    const bytes = Buffer.from(marker, "utf16le");
    if (encoding === "utf-16be") bytes.swap16();
    return bytes.toString("latin1");
  });
  return { encoding, pattern: new RegExp(markers.join("|"), "gi") };
});
const binaryControls = /[\x00-\x08\x0E-\x1F\x7F]/;

const { values } = parseArgs({ options: { "report-json": { type: "string" } } });
const result = scanTrackedFiles();
if (result.findingCount > 0) {
  console.error("Live2D SDK commit guard failed:");
  for (const { file, ruleId } of result.findings) {
    console.error(`- ${JSON.stringify(file)}: ${ruleId}`);
  }
  process.exitCode = 1;
} else {
  console.log(`Live2D SDK commit guard passed (${result.trackedFileCount} tracked paths).`);
}

if (values["report-json"] !== undefined) {
  try {
    writeJsonReport(values["report-json"], result);
  } catch (error) {
    console.error(`Live2D SDK guard report was not written to ${JSON.stringify(values["report-json"])}: ${error.message}`);
    process.exitCode = 1;
  }
}

function scanTrackedFiles() {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).replace(/\r?\n$/, "");
  const git = (args, input) => execFileSync("git", args, { cwd: root, input, maxBuffer: 64 * 1024 * 1024 });
  // Check the staged blobs so unstaged edits cannot hide or introduce a finding.
  const entries = git(["ls-files", "--stage", "-z"]).toString("utf8").split("\0").filter(Boolean).map((entry) => {
    const separator = entry.indexOf("\t");
    const [mode, objectId] = entry.slice(0, separator).split(" ");
    return { mode, objectId, file: entry.slice(separator + 1) };
  });

  const regularBlobs = [...new Set(entries.filter(({ mode }) => mode.startsWith("100")).map(({ objectId }) => objectId))];
  const licensedBlobs = findLicensedBlobs(git, regularBlobs);
  const rulesByPath = new Map();
  for (const { file, mode, objectId } of entries) {
    const rules = rulesByPath.get(file) ?? new Set();
    const parts = file.split("/");
    const basename = parts.at(-1);
    const directories = mode === "160000" ? parts : parts.slice(0, -1);
    if (parts[0] === ".artifacts") rules.add("tracked-artifacts");
    if (coreBasename.test(basename)) rules.add("cubism-core-basename");
    if (directories.some((part, index) => sdkDirectory.test(part) || (/^Core$/i.test(part) && /^Cubism/i.test(directories[index - 1] ?? "")))) {
      rules.add("cubism-sdk-directory");
    }
    if (modelAsset.test(basename)) rules.add("cubism-model-asset");
    if (mode.startsWith("100") && licensedBlobs.has(objectId)) rules.add("cubism-license-header");
    rulesByPath.set(file, rules);
  }

  const findings = [...rulesByPath].flatMap(([file, rules]) => [...rules].map((ruleId) => ({ file, ruleId })));
  return {
    reportVersion: 1,
    type: "live2d-sdk-commit-guard",
    status: findings.length === 0 ? "passed" : "failed",
    trackedFileCount: rulesByPath.size,
    findingCount: findings.length,
    findings
  };
}

function findLicensedBlobs(git, objectIds) {
  const sizes = git(["cat-file", "--batch-check=%(objectsize)"], objectIds.map((id) => `${id}\n`).join(""))
    .toString("utf8").trimEnd().split("\n");
  const matches = new Set();
  for (const [index, objectId] of objectIds.entries()) {
    const size = sizes[index];
    if (!/^\d+$/.test(size)) throw new Error(`Cannot read tracked Git blob ${objectId}`);
    if (Number(size) >= maxTextBytes) continue;
    if (hasLicenseHeader(git(["cat-file", "blob", objectId]))) matches.add(objectId);
  }
  return matches;
}

function hasLicenseHeader(bytes) {
  // Latin-1 preserves each byte at its original offset for the marker searches.
  const raw = bytes.toString("latin1");
  if (asciiLicenseHeader.test(raw) && !binaryControls.test(raw)) return true;

  for (const { encoding, pattern } of utf16LicenseHeaders) {
    for (const match of raw.matchAll(pattern)) {
      if (match.index % 2 !== 0) continue;
      try {
        if (!binaryControls.test(new TextDecoder(encoding, { fatal: true }).decode(bytes))) return true;
      } catch {
        // Invalid UTF-16 may still need to be checked in the other byte order.
      }
      break;
    }
  }
  return false;
}

function writeJsonReport(path, result) {
  const workspace = process.cwd();
  const workspacePath = relative(workspace, resolve(path));
  if (!workspacePath || workspacePath === ".." || workspacePath.startsWith(`..${sep}`) || isAbsolute(workspacePath)) {
    throw new Error(`Live2D SDK guard report must stay inside the workspace: ${path}`);
  }
  // Create each parent without following symlinks so the report cannot escape the workspace.
  const parts = workspacePath.split(sep);
  let current = workspace;
  for (const part of parts.slice(0, -1)) {
    current = join(current, part);
    const stats = lstatSync(current, { throwIfNoEntry: false });
    if (stats === undefined) mkdirSync(current);
    else if (stats.isSymbolicLink()) throw new Error(`report directory ${JSON.stringify(relative(workspace, current))} is a symbolic link`);
    else if (!stats.isDirectory()) throw new Error(`report directory ${JSON.stringify(relative(workspace, current))} is not a directory`);
  }
  const destination = join(current, parts.at(-1));
  const stats = lstatSync(destination, { throwIfNoEntry: false });
  if (stats?.isSymbolicLink()) throw new Error(`report file ${JSON.stringify(workspacePath)} is a symbolic link`);
  if (stats !== undefined && !stats.isFile()) throw new Error(`report file ${JSON.stringify(workspacePath)} is not a regular file`);
  const fd = openSync(destination, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0), 0o666);
  try {
    writeFileSync(fd, `${JSON.stringify(result, null, 2)}\n`);
  } finally {
    closeSync(fd);
  }
}
