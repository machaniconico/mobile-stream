import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  realpathSync
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const defaultRepoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const coreLibraryBasename = "libLive2DCubismCore";
const maximumArtifactSizeBytes = 512 * 1024 * 1024;
const maximumTextArtifactSizeBytes = 16 * 1024 * 1024;
const maximumLinkedSourceFileCount = 20_000;
const maximumLinkedSourceTreeSizeBytes = 2 * 1024 * 1024 * 1024;
const maximumReleaseTrustManifestSizeBytes = 64 * 1024;
const releaseTrustManifestPath = ["config", "live2d-release-trust.json"];
const trustedGitExecutable = process.platform === "win32"
  ? "C:\\Program Files\\Git\\cmd\\git.exe"
  : "/usr/bin/git";
const blockedGitToolchainEnvironmentNames = new Set(["DEVELOPER_DIR", "SDKROOT", "TOOLCHAINS"]);

const requiredFixedArtifacts = [
  {
    id: "coreHeader",
    label: "Core header",
    relativePath: ["Core", "include", "Live2DCubismCore.h"],
    validation: { kind: "text", tokens: ["csmGetVersion", "csmReviveMocInPlace"] }
  },
  {
    id: "frameworkCmake",
    label: "Framework CMakeLists",
    relativePath: ["Framework", "CMakeLists.txt"],
    validation: { kind: "text", tokens: ["add_library", "../Core/include"] }
  },
  {
    id: "frameworkHeader",
    label: "Cubism Framework header",
    relativePath: ["Framework", "src", "CubismFramework.hpp"],
    validation: { kind: "text", tokens: ["class CubismFramework", "StartUp", "Initialize"] }
  },
  {
    id: "openGlRendererSource",
    label: "OpenGL renderer source",
    relativePath: ["Framework", "src", "Rendering", "OpenGL", "CubismRenderer_OpenGLES2.cpp"],
    validation: { kind: "text", tokens: ["CubismRenderer_OpenGLES2"] }
  },
  {
    id: "openGlRendererHeader",
    label: "OpenGL renderer header",
    relativePath: ["Framework", "src", "Rendering", "OpenGL", "CubismRenderer_OpenGLES2.hpp"],
    validation: { kind: "text", tokens: ["CubismRenderer_OpenGLES2"] }
  },
  {
    id: "metalRendererSource",
    label: "Metal renderer source",
    relativePath: ["Framework", "src", "Rendering", "Metal", "CubismRenderer_Metal.mm"],
    validation: { kind: "text", tokens: ["CubismRenderer_Metal"] }
  },
  {
    id: "metalRendererHeader",
    label: "Metal renderer header",
    relativePath: ["Framework", "src", "Rendering", "Metal", "CubismRenderer_Metal.hpp"],
    validation: { kind: "text", tokens: ["CubismRenderer_Metal"] }
  },
  {
    id: "iosDeviceArm64",
    label: "iOS device arm64 Core library",
    relativePath: ["Core", "lib", "ios", "Release-iphoneos", `${coreLibraryBasename}.a`],
    validation: { kind: "core-binary", architecture: "arm64" }
  },
  {
    id: "iosSimulatorArm64",
    label: "iOS simulator arm64 Core library",
    relativePath: ["Core", "lib", "ios", "Release-iphonesimulator-arm64", `${coreLibraryBasename}.a`],
    validation: { kind: "core-binary", architecture: "arm64" }
  }
];

const androidArtifactDefinitions = ["arm64-v8a", "x86", "x86_64"].map((abi) => ({
  id: `android-${abi}`,
  label: `Android ${abi} Core library`,
  relativePaths: [
    ["Core", "lib", "android", abi, `${coreLibraryBasename}.a`],
    ["Core", "lib", "android", abi, `${coreLibraryBasename}.so`],
    ["Core", "dll", "android", abi, `${coreLibraryBasename}.so`]
  ],
  validation: { kind: "core-binary", architecture: abi }
}));

const iosCorePlatforms = [
  { id: "iosDeviceArm64", platform: "iphoneos" },
  { id: "iosSimulatorArm64", platform: "iphonesimulator-arm64" }
];

export const live2dNativeSdkRequiredMessage = "Verified Live2D native SDK configuration is required but missing.";

export function getIosCoreBindings(report) {
  return iosCorePlatforms.map(({ id, platform }) => {
    const { relativePath, size, sha256 } = report.requiredArtifacts.find((artifact) => artifact.id === id);
    return { platform, relativePath, size, sha256 };
  });
}

const optionalArtifactDefinitions = [
  {
    id: "iosSimulatorX86_64",
    label: "iOS simulator x86_64 Core library",
    relativePaths: [
      ["Core", "lib", "ios", "Release-iphonesimulator-x86_64", `${coreLibraryBasename}.a`]
    ],
    validation: { kind: "core-binary", architecture: "x86_64" }
  }
];

class SafeValidationError extends Error {}

class CliUsageError extends Error {}

export function parseLive2dNativeSdkArgs(argv) {
  const options = { json: false, release: false, sdkRoot: undefined };
  const seen = new Set();

  for (const argument of argv) {
    let key;
    if (argument === "--json") {
      key = "json";
      options.json = true;
    } else if (argument === "--release") {
      key = "release";
      options.release = true;
    } else if (argument.startsWith("--sdk-root=")) {
      key = "sdkRoot";
      options.sdkRoot = argument.slice("--sdk-root=".length);
      if (!options.sdkRoot) {
        throw new CliUsageError("The --sdk-root value is required.");
      }
    } else {
      throw new CliUsageError("Unknown command-line flag.");
    }

    if (seen.has(key)) {
      throw new CliUsageError("Duplicate command-line flag.");
    }
    seen.add(key);
  }

  return options;
}

export function createLive2dTrustedGitEnvironment(
  environment = process.env,
  platform = process.platform
) {
  const gitEnvironment = Object.fromEntries(
    Object.entries(environment).filter(([name]) => {
      const normalizedName = name.toUpperCase();
      return (
        !normalizedName.startsWith("GIT_") &&
        !blockedGitToolchainEnvironmentNames.has(normalizedName)
      );
    })
  );
  gitEnvironment.GIT_CONFIG_NOSYSTEM = "1";
  gitEnvironment.GIT_CONFIG_GLOBAL = platform === "win32" ? "NUL" : "/dev/null";
  gitEnvironment.GIT_NO_REPLACE_OBJECTS = "1";
  gitEnvironment.LC_ALL = "C";
  return gitEnvironment;
}

export function isPublicationLicenseIdPlaceholder(value) {
  if (typeof value !== "string") {
    return true;
  }

  const trimmed = value.trim();
  if (trimmed.length < 4) {
    return true;
  }

  const compact = trimmed.toLowerCase().replace(/[^a-z0-9]+/gu, "");
  const exactPlaceholders = new Set([
    "changeme",
    "dummy",
    "example",
    "fake",
    "licenseid",
    "mlclive2dpublicationlicenseid",
    "none",
    "notapplicable",
    "notset",
    "null",
    "pending",
    "placeholder",
    "publicationlicenseid",
    "replace",
    "replaceme",
    "sample",
    "tbd",
    "test",
    "todo",
    "unknown",
    "unset",
    "yourlicenseid"
  ]);

  return (
    exactPlaceholders.has(compact) ||
    /^(change|dummy|enter|example|fake|insert|placeholder|replace|sample|test|todo|your)/u.test(compact) ||
    /^(x+|0+)$/u.test(compact)
  );
}

export function verifyLive2dNativeSdk({
  sdkRoot,
  release = false,
  env = process.env,
  repoRoot = defaultRepoRoot
} = {}) {
  const report = createReport(release);

  if (env.MLC_LIVE2D_SDK_LICENSE_ACCEPTED !== "1") {
    report.errors.push("MLC_LIVE2D_SDK_LICENSE_ACCEPTED=1 is required.");
  }

  if (release && isPublicationLicenseIdPlaceholder(env.MLC_LIVE2D_PUBLICATION_LICENSE_ID)) {
    report.errors.push("A non-placeholder MLC_LIVE2D_PUBLICATION_LICENSE_ID is required for release verification.");
  }

  const configuredRoot = sdkRoot ?? env.MLC_LIVE2D_SDK_ROOT;
  if (typeof configuredRoot !== "string" || configuredRoot.length === 0) {
    report.errors.push("An SDK root must be supplied with --sdk-root or MLC_LIVE2D_SDK_ROOT.");
  } else {
    report.sdkBasename = basename(configuredRoot);
  }

  if (report.errors.length > 0) {
    return report;
  }

  let packageRoot;
  try {
    packageRoot = resolveAndValidatePackageRoot(configuredRoot, repoRoot);
    report.sdkBasename = basename(packageRoot);
  } catch (error) {
    report.errors.push(toSafeMessage(error));
    return report;
  }

  const requiredDefinitions = [...requiredFixedArtifacts, ...androidArtifactDefinitions];
  for (const definition of requiredDefinitions) {
    const inspection = inspectArtifactAlternatives(packageRoot, definition);
    if (inspection.status === "present") {
      report.requiredArtifacts.push(toArtifactRecord(definition, inspection, packageRoot));
    } else if (inspection.status === "unsafe") {
      report.errors.push(`Required artifact is unsafe: ${definition.label}.`);
    } else {
      report.errors.push(`Missing required artifact: ${definition.label}.`);
    }
  }

  for (const definition of optionalArtifactDefinitions) {
    const inspection = inspectArtifactAlternatives(packageRoot, definition);
    report.optionalArtifacts.push(
      inspection.status === "present"
        ? toArtifactRecord(definition, inspection, packageRoot)
        : { id: definition.id, label: definition.label, status: inspection.status }
    );
  }

  try {
    report.linkedSourceTree = fingerprintLinkedSourceTree(packageRoot);
  } catch (error) {
    report.errors.push(toSafeMessage(error));
  }

  report.frameworkGitCommit = readFrameworkGitCommit(packageRoot);

  if (report.errors.length === 0) {
    report.fingerprint = fingerprintRequiredArtifacts(
      [
        ...report.requiredArtifacts,
        ...report.optionalArtifacts.filter((artifact) => artifact.status === "present")
      ],
      report.frameworkGitCommit,
      report.linkedSourceTree
    );
    if (release) {
      try {
        verifyReleaseTrust({
          repoRoot,
          sdkFingerprint: report.fingerprint,
          publicationLicenseId: env.MLC_LIVE2D_PUBLICATION_LICENSE_ID
        });
        report.releaseTrustVerified = true;
      } catch (error) {
        report.errors.push(toSafeMessage(error));
      }
    }
    report.ok = report.errors.length === 0;
  }

  return report;
}

export function formatLive2dNativeSdkReport(report, { json = false } = {}) {
  if (json) {
    return JSON.stringify(report);
  }

  const lines = [`${report.ok ? "PASS" : "FAIL"}: Live2D Native SDK verification`, `Mode: ${report.mode}`];
  if (report.sdkBasename) {
    lines.push(`SDK: ${report.sdkBasename}`);
  }

  if (report.frameworkGitCommit) {
    lines.push(`Framework commit: ${report.frameworkGitCommit}`);
  }

  for (const artifact of report.requiredArtifacts) {
    lines.push(`Required: ${artifact.basename} (${artifact.size} bytes, SHA-256 ${artifact.sha256})`);
  }

  for (const artifact of report.optionalArtifacts) {
    if (artifact.status === "present") {
      lines.push(`Optional: ${artifact.label}: present (${artifact.basename})`);
    } else {
      lines.push(`Optional: ${artifact.label}: ${artifact.status}`);
    }
  }

  if (report.fingerprint) {
    lines.push(`Fingerprint SHA-256: ${report.fingerprint}`);
  }
  if (report.releaseTrustVerified) {
    lines.push("Release trust: verified against committed fingerprint attestation");
  }

  for (const error of report.errors) {
    lines.push(`Error: ${error}`);
  }

  return lines.join("\n");
}

export function runLive2dNativeSdkCli({
  argv = process.argv.slice(2),
  env = process.env,
  repoRoot = defaultRepoRoot,
  write = (value) => process.stdout.write(value)
} = {}) {
  const wantsJson = argv.includes("--json");
  let options;

  try {
    options = parseLive2dNativeSdkArgs(argv);
  } catch (error) {
    const report = createReport(argv.includes("--release"));
    report.errors.push(toSafeMessage(error));
    const safeReport = redactReportForCli(report, { env });
    write(`${formatLive2dNativeSdkReport(safeReport, { json: wantsJson })}\n`);
    return 1;
  }

  let report;
  try {
    report = verifyLive2dNativeSdk({
      sdkRoot: options.sdkRoot,
      release: options.release,
      env,
      repoRoot
    });
  } catch {
    report = createReport(options.release);
    report.errors.push("Unexpected verification failure.");
  }

  const safeReport = redactReportForCli(report, {
    env,
    sdkRoot: options.sdkRoot ?? env.MLC_LIVE2D_SDK_ROOT
  });
  write(`${formatLive2dNativeSdkReport(safeReport, { json: options.json })}\n`);
  return report.ok ? 0 : 1;
}

function createReport(release) {
  return {
    schemaVersion: 2,
    ok: false,
    mode: release ? "release" : "development",
    sdkBasename: null,
    frameworkGitCommit: null,
    linkedSourceTree: null,
    fingerprint: null,
    releaseTrustVerified: false,
    requiredArtifacts: [],
    optionalArtifacts: [],
    errors: []
  };
}

function resolveAndValidatePackageRoot(configuredRoot, repoRoot) {
  if (!isAbsolute(configuredRoot)) {
    throw new SafeValidationError("SDK root must be an absolute path.");
  }

  const configuredInspection = inspectDirectory(configuredRoot);
  if (configuredInspection === "symlink") {
    throw new SafeValidationError("SDK root must not be a symbolic link.");
  }
  if (configuredInspection !== "directory") {
    throw new SafeValidationError("SDK root must be an existing directory.");
  }

  const configuredRealPath = safeRealpath(configuredRoot);
  const repoRealPath = safeRealpath(repoRoot);
  if (isWithin(repoRealPath, configuredRealPath)) {
    throw new SafeValidationError("SDK root must be outside the repository.");
  }

  const packageRoot = discoverPackageRoot(configuredRoot);
  const packageInspection = inspectDirectory(packageRoot);
  if (packageInspection === "symlink") {
    throw new SafeValidationError("Discovered SDK package root must not be a symbolic link.");
  }
  if (packageInspection !== "directory") {
    throw new SafeValidationError("Discovered SDK package root is not a directory.");
  }

  const packageRealPath = safeRealpath(packageRoot);
  if (isWithin(repoRealPath, packageRealPath)) {
    throw new SafeValidationError("SDK package root must be outside the repository.");
  }

  for (const directoryName of ["Core", "Framework"]) {
    const inspection = inspectPath(packageRoot, [directoryName], "directory");
    if (inspection.status !== "present") {
      throw new SafeValidationError(`SDK ${directoryName} directory is missing or unsafe.`);
    }
  }

  return packageRoot;
}

function discoverPackageRoot(configuredRoot) {
  if (hasCoreAndFrameworkEntries(configuredRoot)) {
    return configuredRoot;
  }

  let entries;
  try {
    entries = readdirSync(configuredRoot, { withFileTypes: true });
  } catch {
    throw new SafeValidationError("SDK root could not be inspected.");
  }

  const candidates = [];
  for (const entry of entries) {
    const candidate = join(configuredRoot, entry.name);
    if (inspectDirectory(candidate) === "directory" && hasCoreAndFrameworkEntries(candidate)) {
      candidates.push(candidate);
    }
  }

  if (candidates.length === 0) {
    throw new SafeValidationError("A package containing Core and Framework was not found at the SDK root or one level below.");
  }
  if (candidates.length > 1) {
    throw new SafeValidationError("Multiple SDK packages were found one level below the SDK root.");
  }

  return candidates[0];
}

function hasCoreAndFrameworkEntries(path) {
  return inspectDirectory(join(path, "Core")) !== "missing" && inspectDirectory(join(path, "Framework")) !== "missing";
}

function inspectDirectory(path) {
  try {
    const stats = lstatSync(path);
    if (stats.isSymbolicLink()) {
      return "symlink";
    }
    return stats.isDirectory() ? "directory" : "other";
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
      return "missing";
    }
    return "other";
  }
}

function inspectArtifactAlternatives(packageRoot, definition) {
  const paths = definition.relativePaths ?? [definition.relativePath];
  const inspections = paths.map((artifactPath) =>
    inspectPath(packageRoot, artifactPath, "file", definition.validation)
  );

  if (inspections.some((inspection) => inspection.status === "unsafe")) {
    return { status: "unsafe" };
  }

  const present = inspections.find((inspection) => inspection.status === "present");
  return present ?? { status: "missing" };
}

function inspectPath(packageRoot, pathParts, expectedType, validation) {
  let current = packageRoot;
  for (let index = 0; index < pathParts.length; index += 1) {
    current = join(current, pathParts[index]);
    let stats;
    try {
      stats = lstatSync(current);
    } catch (error) {
      if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
        return { status: "missing" };
      }
      return { status: "unsafe" };
    }

    if (stats.isSymbolicLink()) {
      return { status: "unsafe" };
    }

    const isLast = index === pathParts.length - 1;
    if (!isLast && !stats.isDirectory()) {
      return { status: "unsafe" };
    }
    if (isLast && expectedType === "directory" && !stats.isDirectory()) {
      return { status: "unsafe" };
    }
    if (isLast && expectedType === "file" && !stats.isFile()) {
      return { status: "unsafe" };
    }
  }

  if (expectedType === "directory") {
    return { status: "present" };
  }

  try {
    const fingerprint = hashRegularFile(current, validation);
    if (fingerprint.size === 0) {
      return { status: "unsafe" };
    }
    return { status: "present", path: current, ...fingerprint };
  } catch {
    return { status: "unsafe" };
  }
}

function fingerprintLinkedSourceTree(packageRoot) {
  const records = [];
  collectLinkedSourceFiles(packageRoot, ["Core", "include"], records, false);
  collectLinkedSourceFiles(packageRoot, ["Framework"], records, true);
  records.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);

  const totalSize = records.reduce((sum, record) => sum + record.size, 0);
  if (
    records.length === 0 ||
    records.length > maximumLinkedSourceFileCount ||
    totalSize > maximumLinkedSourceTreeSizeBytes
  ) {
    throw new SafeValidationError("Linked Cubism source tree is outside the accepted size limits.");
  }

  return {
    fileCount: records.length,
    totalSize,
    sha256: fingerprintLinkedSourceRecords(records)
  };
}

function collectLinkedSourceFiles(packageRoot, pathParts, records, excludeFrameworkGitMetadata) {
  const directoryInspection = inspectPath(packageRoot, pathParts, "directory");
  if (directoryInspection.status !== "present") {
    throw new SafeValidationError("Linked Cubism source tree is missing or unsafe.");
  }

  const directoryPath = join(packageRoot, ...pathParts);
  let entries;
  try {
    entries = readdirSync(directoryPath, { withFileTypes: true })
      .sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
  } catch {
    throw new SafeValidationError("Linked Cubism source tree could not be inspected safely.");
  }

  for (const entry of entries) {
    if (excludeFrameworkGitMetadata && pathParts.length === 1 && entry.name === ".git") {
      continue;
    }
    const childParts = [...pathParts, entry.name];
    const childPath = join(packageRoot, ...childParts);
    let stats;
    try {
      stats = lstatSync(childPath);
    } catch {
      throw new SafeValidationError("Linked Cubism source tree changed while it was inspected.");
    }
    if (stats.isSymbolicLink()) {
      throw new SafeValidationError("Linked Cubism source tree must not contain symbolic links.");
    }
    if (stats.isDirectory()) {
      collectLinkedSourceFiles(packageRoot, childParts, records, false);
      continue;
    }
    if (!stats.isFile()) {
      throw new SafeValidationError("Linked Cubism source tree must contain only regular files and directories.");
    }

    const fingerprint = hashRegularFile(childPath, undefined, { allowEmpty: true });
    const relativePath = childParts.join("/");
    if (!isSafeBindingRelativePath(relativePath)) {
      throw new SafeValidationError("Linked Cubism source tree contains a path that cannot be bound safely.");
    }
    records.push({
      path: relativePath,
      size: fingerprint.size,
      sha256: fingerprint.sha256
    });
    if (records.length > maximumLinkedSourceFileCount) {
      throw new SafeValidationError("Linked Cubism source tree is outside the accepted size limits.");
    }
  }
}

function hashRegularFile(path, validation, { allowEmpty = false } = {}) {
  const noFollow = constants.O_NOFOLLOW ?? 0;
  const descriptor = openSync(path, constants.O_RDONLY | noFollow);
  try {
    const stats = fstatSync(descriptor);
    if (!stats.isFile()) {
      throw new SafeValidationError("Artifact is not a regular file.");
    }
    if (stats.size < 0 || (!allowEmpty && stats.size === 0) || stats.size > maximumArtifactSizeBytes) {
      throw new SafeValidationError("Artifact size is outside the accepted range.");
    }

    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let totalBytesRead = 0;
    while (totalBytesRead < stats.size) {
      const remaining = stats.size - totalBytesRead;
      const bytesRead = readSync(descriptor, buffer, 0, Math.min(buffer.length, remaining), null);
      if (bytesRead <= 0) {
        throw new SafeValidationError("Artifact changed while it was being read.");
      }
      hash.update(buffer.subarray(0, bytesRead));
      totalBytesRead += bytesRead;
    }
    if (readSync(descriptor, buffer, 0, 1, null) !== 0) {
      throw new SafeValidationError("Artifact changed while it was being read.");
    }

    return {
      size: stats.size,
      sha256: hash.digest("hex"),
      ...validateArtifactDescriptor(descriptor, stats.size, validation)
    };
  } finally {
    closeSync(descriptor);
  }
}

function toArtifactRecord(definition, inspection, packageRoot) {
  const relativePath = relative(packageRoot, inspection.path).split(sep).join("/");
  if (!isSafeBindingRelativePath(relativePath)) {
    throw new SafeValidationError("Artifact path cannot be bound safely.");
  }
  const record = {
    id: definition.id,
    label: definition.label,
    status: "present",
    basename: basename(inspection.path),
    relativePath,
    size: inspection.size,
    sha256: inspection.sha256
  };
  if (inspection.format) {
    record.format = inspection.format;
  }
  if (inspection.architecture) {
    record.architecture = inspection.architecture;
  }
  if (inspection.coreSymbolVerified) {
    record.coreSymbolVerified = true;
  }
  return record;
}

function fingerprintLinkedSourceRecords(records) {
  const hash = createHash("sha256");
  for (const record of records) {
    hash.update(`${record.path}|${record.size}|${record.sha256}\n`, "utf8");
  }
  return hash.digest("hex");
}

function isSafeBindingRelativePath(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    !value.startsWith("/") &&
    !value.split("/").includes("..") &&
    /^[\x20-\x7e]+$/u.test(value) &&
    !/[\\|;]/u.test(value)
  );
}

function validateArtifactDescriptor(descriptor, size, validation) {
  if (!validation) {
    return {};
  }
  if (validation.kind === "text") {
    if (size > maximumTextArtifactSizeBytes) {
      throw new SafeValidationError("Text artifact is too large.");
    }
    const buffer = Buffer.alloc(size);
    readExactly(descriptor, buffer, 0);
    const text = buffer.toString("utf8");
    if (!validation.tokens.every((token) => text.includes(token))) {
      throw new SafeValidationError("Text artifact does not match the expected Cubism source contract.");
    }
    return { format: "source" };
  }
  if (validation.kind === "core-binary") {
    const binary = inspectCoreBinary(descriptor, size);
    if (binary.architecture !== validation.architecture) {
      throw new SafeValidationError("Core binary architecture does not match its SDK path.");
    }
    if (!descriptorContainsAscii(descriptor, size, "csmGetVersion")) {
      throw new SafeValidationError("Core binary is missing the required Cubism symbol.");
    }
    return {
      format: binary.format,
      architecture: binary.architecture,
      coreSymbolVerified: true
    };
  }
  throw new SafeValidationError("Artifact validation contract is unsupported.");
}

function inspectCoreBinary(descriptor, size) {
  const magic = Buffer.alloc(8);
  readExactly(descriptor, magic, 0);
  const directObject = inspectObjectHeader(descriptor, 0, size);
  if (directObject) {
    return directObject;
  }
  if (magic.toString("ascii") !== "!<arch>\n") {
    throw new SafeValidationError("Core binary is not an ELF, Mach-O, or ar archive.");
  }

  let offset = 8;
  while (offset + 60 <= size) {
    const header = Buffer.alloc(60);
    readExactly(descriptor, header, offset);
    if (header.subarray(58, 60).toString("ascii") !== "`\n") {
      throw new SafeValidationError("Core archive member header is invalid.");
    }
    const rawMemberSize = Number.parseInt(header.subarray(48, 58).toString("ascii").trim(), 10);
    if (!Number.isSafeInteger(rawMemberSize) || rawMemberSize < 0 || offset + 60 + rawMemberSize > size) {
      throw new SafeValidationError("Core archive member size is invalid.");
    }
    const memberName = header.subarray(0, 16).toString("ascii").trim();
    const extendedNameLength = memberName.startsWith("#1/")
      ? Number.parseInt(memberName.slice(3), 10)
      : 0;
    if (!Number.isSafeInteger(extendedNameLength) || extendedNameLength < 0 || extendedNameLength > rawMemberSize) {
      throw new SafeValidationError("Core archive member name is invalid.");
    }
    const dataOffset = offset + 60 + extendedNameLength;
    const dataSize = rawMemberSize - extendedNameLength;
    const object = inspectObjectHeader(descriptor, dataOffset, dataSize);
    if (object) {
      return { ...object, format: `ar-${object.format}` };
    }
    offset += 60 + rawMemberSize + (rawMemberSize % 2);
  }
  throw new SafeValidationError("Core archive contains no supported object architecture.");
}

function inspectObjectHeader(descriptor, offset, availableSize) {
  if (availableSize < 20) {
    return null;
  }
  const header = Buffer.alloc(20);
  readExactly(descriptor, header, offset);
  if (header[0] === 0x7f && header.subarray(1, 4).toString("ascii") === "ELF") {
    if (header[5] !== 1) {
      throw new SafeValidationError("Big-endian ELF Core binaries are unsupported.");
    }
    const architecture = new Map([
      [183, "arm64-v8a"],
      [3, "x86"],
      [62, "x86_64"]
    ]).get(header.readUInt16LE(18));
    if (!architecture) {
      throw new SafeValidationError("ELF Core binary architecture is unsupported.");
    }
    return { format: "elf", architecture };
  }
  const machMagic = header.readUInt32LE(0);
  if (machMagic === 0xfeedface || machMagic === 0xfeedfacf) {
    const architecture = new Map([
      [0x0100000c, "arm64"],
      [0x01000007, "x86_64"]
    ]).get(header.readUInt32LE(4));
    if (!architecture) {
      throw new SafeValidationError("Mach-O Core binary architecture is unsupported.");
    }
    return { format: "mach-o", architecture };
  }
  return null;
}

function descriptorContainsAscii(descriptor, size, value) {
  const needle = Buffer.from(value, "ascii");
  const chunkSize = 64 * 1024;
  const overlapSize = Math.max(needle.length - 1, 0);
  let position = 0;
  let overlap = Buffer.alloc(0);
  while (position < size) {
    const bytesToRead = Math.min(chunkSize, size - position);
    const chunk = Buffer.allocUnsafe(bytesToRead);
    readExactly(descriptor, chunk, position);
    const searchable = overlap.length > 0 ? Buffer.concat([overlap, chunk]) : chunk;
    if (searchable.indexOf(needle) >= 0) {
      return true;
    }
    overlap = searchable.subarray(Math.max(0, searchable.length - overlapSize));
    position += bytesToRead;
  }
  return false;
}

function readExactly(descriptor, buffer, position) {
  let offset = 0;
  while (offset < buffer.length) {
    const bytesRead = readSync(descriptor, buffer, offset, buffer.length - offset, position + offset);
    if (bytesRead <= 0) {
      throw new SafeValidationError("Artifact changed while it was being inspected.");
    }
    offset += bytesRead;
  }
}

function fingerprintRequiredArtifacts(artifacts, frameworkGitCommit, linkedSourceTree) {
  const payload = artifacts.map(({ id, size, sha256 }) => ({ id, size, sha256 }));
  return createHash("sha256")
    .update(JSON.stringify({ artifacts: payload, frameworkGitCommit, linkedSourceTree }))
    .digest("hex");
}

function redactReportForCli(report, { env, sdkRoot } = {}) {
  const secrets = [
    sdkRoot,
    env?.MLC_LIVE2D_SDK_ROOT,
    env?.MLC_LIVE2D_PUBLICATION_LICENSE_ID,
    report?.sdkBasename
  ]
    .filter((value) => typeof value === "string" && value.length > 0)
    .flatMap((value) => [value, value.trim()])
    .filter(Boolean);

  const redact = (value) => {
    if (typeof value === "string") {
      let redacted = value;
      for (const secret of secrets) {
        redacted = redacted.split(secret).join("[redacted]");
      }
      return redacted;
    }
    if (Array.isArray(value)) {
      return value.map(redact);
    }
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, redact(child)]));
    }
    return value;
  };

  return redact(report);
}

function verifyReleaseTrust({ repoRoot, sdkFingerprint, publicationLicenseId }) {
  const inspection = inspectPath(repoRoot, releaseTrustManifestPath, "file");
  if (inspection.status !== "present") {
    throw new SafeValidationError(
      "A committed config/live2d-release-trust.json fingerprint attestation is required for release verification."
    );
  }

  const manifestPath = join(repoRoot, ...releaseTrustManifestPath);
  let manifestText;
  let manifest;
  try {
    manifestText = readBoundedRegularFile(manifestPath, maximumReleaseTrustManifestSizeBytes);
    verifyCommittedReleaseTrust(repoRoot, manifestText);
    manifest = JSON.parse(manifestText);
  } catch (error) {
    if (error instanceof SafeValidationError) {
      throw error;
    }
    throw new SafeValidationError("The committed Live2D release trust manifest is invalid.");
  }

  const sha256Pattern = /^[a-f0-9]{64}$/u;
  if (
    manifest === null ||
    Array.isArray(manifest) ||
    typeof manifest !== "object" ||
    manifest.schemaVersion !== 1 ||
    !sha256Pattern.test(manifest.sdkFingerprintSha256) ||
    !sha256Pattern.test(manifest.publicationLicenseIdSha256)
  ) {
    throw new SafeValidationError("The committed Live2D release trust manifest is invalid.");
  }

  if (manifest.sdkFingerprintSha256 !== sdkFingerprint) {
    throw new SafeValidationError("The Live2D SDK fingerprint does not match the committed release trust attestation.");
  }
  if (manifest.publicationLicenseIdSha256 !== sha256Text(publicationLicenseId.trim())) {
    throw new SafeValidationError(
      "The Live2D publication approval reference does not match the committed release trust attestation."
    );
  }
}

function verifyCommittedReleaseTrust(repoRoot, workingTreeContents) {
  const gitEnvironment = createLive2dTrustedGitEnvironment();
  const commonOptions = {
    cwd: repoRoot,
    env: gitEnvironment,
    encoding: "utf8",
    maxBuffer: maximumReleaseTrustManifestSizeBytes * 2
  };
  const topLevel = spawnSync(trustedGitExecutable, ["rev-parse", "--show-toplevel"], commonOptions);
  if (
    topLevel.status !== 0 ||
    safeRealpath(topLevel.stdout.trim()) !== safeRealpath(repoRoot)
  ) {
    throw new SafeValidationError("The Live2D release trust manifest must belong to the repository root Git HEAD.");
  }

  const headBefore = spawnSync(
    trustedGitExecutable,
    ["rev-parse", "--verify", "HEAD^{commit}"],
    commonOptions
  );
  const headCommit = headBefore.stdout.trim();
  if (headBefore.status !== 0 || !/^[a-f0-9]{40,64}$/u.test(headCommit)) {
    throw new SafeValidationError("The Live2D release trust manifest must belong to a valid Git HEAD commit.");
  }

  const committed = spawnSync(
    trustedGitExecutable,
    ["cat-file", "blob", `${headCommit}:${releaseTrustManifestPath.join("/")}`],
    commonOptions
  );
  if (committed.status !== 0 || committed.stdout !== workingTreeContents) {
    throw new SafeValidationError(
      "The Live2D release trust manifest must exactly match the version committed in Git HEAD."
    );
  }

  const headAfter = spawnSync(
    trustedGitExecutable,
    ["rev-parse", "--verify", "HEAD^{commit}"],
    commonOptions
  );
  if (headAfter.status !== 0 || headAfter.stdout.trim() !== headCommit) {
    throw new SafeValidationError("Git HEAD changed while the Live2D release trust manifest was verified.");
  }
}

function readBoundedRegularFile(path, maximumSize) {
  const descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = fstatSync(descriptor);
    if (!before.isFile() || before.size <= 0 || before.size > maximumSize) {
      throw new SafeValidationError("The committed Live2D release trust manifest is unsafe.");
    }
    const buffer = Buffer.alloc(before.size);
    readExactly(descriptor, buffer, 0);
    const after = fstatSync(descriptor);
    if (
      after.dev !== before.dev ||
      after.ino !== before.ino ||
      after.size !== before.size ||
      after.mtimeMs !== before.mtimeMs ||
      after.ctimeMs !== before.ctimeMs
    ) {
      throw new SafeValidationError("The committed Live2D release trust manifest changed while it was read.");
    }
    return buffer.toString("utf8");
  } finally {
    closeSync(descriptor);
  }
}

function sha256Text(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function readFrameworkGitCommit(packageRoot) {
  try {
    const frameworkRoot = join(packageRoot, "Framework");
    const dotGitPath = join(frameworkRoot, ".git");
    let dotGitStats;
    try {
      dotGitStats = lstatSync(dotGitPath);
    } catch (error) {
      if (error?.code === "ENOENT") {
        return null;
      }
      return null;
    }

    if (dotGitStats.isSymbolicLink()) {
      return null;
    }

    let gitDirectory = dotGitPath;
    if (dotGitStats.isFile()) {
      const gitFile = readFileSync(dotGitPath, "utf8").trim();
      const match = /^gitdir:\s*(.+)$/u.exec(gitFile);
      if (!match) {
        return null;
      }
      gitDirectory = resolve(frameworkRoot, match[1]);
    } else if (!dotGitStats.isDirectory()) {
      return null;
    }

    if (!isWithin(safeRealpath(packageRoot), safeRealpath(gitDirectory))) {
      return null;
    }

    const head = safeReadGitFile(packageRoot, join(gitDirectory, "HEAD"));
    const detachedCommit = parseCommit(head);
    if (detachedCommit) {
      return detachedCommit;
    }

    const refMatch = /^ref:\s*([^\s]+)$/u.exec(head.trim());
    if (!refMatch || !isSafeGitRef(refMatch[1])) {
      return null;
    }

    try {
      const refValue = safeReadGitFile(packageRoot, join(gitDirectory, ...refMatch[1].split("/")));
      return parseCommit(refValue);
    } catch {
      const packedRefs = safeReadGitFile(packageRoot, join(gitDirectory, "packed-refs"));
      for (const line of packedRefs.split(/\r?\n/u)) {
        const packedMatch = /^([a-f0-9]{40}|[a-f0-9]{64})\s+(.+)$/u.exec(line);
        if (packedMatch?.[2] === refMatch[1]) {
          return packedMatch[1];
        }
      }
      return null;
    }
  } catch {
    return null;
  }
}

function safeReadGitFile(packageRoot, targetPath) {
  const targetRelative = relative(packageRoot, targetPath);
  if (targetRelative === "" || targetRelative === ".." || targetRelative.startsWith(`..${sep}`) || isAbsolute(targetRelative)) {
    throw new SafeValidationError("Git metadata is outside the SDK package.");
  }

  const inspection = inspectPath(packageRoot, targetRelative.split(sep), "file");
  if (inspection.status !== "present") {
    throw new SafeValidationError("Git metadata is missing or unsafe.");
  }
  return readFileSync(targetPath, "utf8");
}

function parseCommit(value) {
  const match = /^([a-f0-9]{40}|[a-f0-9]{64})\s*$/u.exec(value);
  return match?.[1] ?? null;
}

function isSafeGitRef(value) {
  return (
    /^(HEAD|refs\/[A-Za-z0-9._\/-]+)$/u.test(value) &&
    !value.includes("..") &&
    !value.includes("//") &&
    !value.endsWith("/")
  );
}

function safeRealpath(path) {
  try {
    return realpathSync(path);
  } catch {
    throw new SafeValidationError("A required directory could not be resolved.");
  }
}

function isWithin(parentPath, childPath) {
  const pathFromParent = relative(parentPath, childPath);
  return pathFromParent === "" || (!pathFromParent.startsWith(`..${sep}`) && pathFromParent !== ".." && !isAbsolute(pathFromParent));
}

function toSafeMessage(error) {
  if (error instanceof SafeValidationError || error instanceof CliUsageError) {
    return error.message;
  }
  return "Unexpected verification failure.";
}
