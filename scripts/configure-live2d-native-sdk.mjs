import { createHash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  fchmodSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync
} from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { getIosCoreBindings, verifyLive2dNativeSdk } from "./live2d-native-sdk.mjs";

const defaultRepoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outputRelativeParts = [".artifacts", "live2d-native-sdk"];
const outputFileNames = Object.freeze({
  manifest: "manifest.json",
  androidCmake: "live2d-native-sdk.cmake",
  iosXcconfig: "live2d-native-sdk.xcconfig",
  ready: "ready.json"
});
const lockFileName = ".configure.lock";
const sha256Pattern = /^[a-f0-9]{64}$/u;

export const LIVE2D_NATIVE_SDK_OUTPUT_FILES = outputFileNames;

class SafeConfigurationError extends Error {
  constructor(message, details = []) {
    super(message);
    this.name = "SafeConfigurationError";
    this.details = details;
  }
}

export function parseConfigureLive2dNativeSdkArgs(argv) {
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
        throw new SafeConfigurationError("The --sdk-root value is required.");
      }
    } else {
      throw new SafeConfigurationError("Unknown command-line flag.");
    }

    if (seen.has(key)) {
      throw new SafeConfigurationError("Duplicate command-line flag.");
    }
    seen.add(key);
  }

  return options;
}

export function configureLive2dNativeSdk({
  sdkRoot,
  release = false,
  env = process.env,
  repoRoot = defaultRepoRoot,
  outputDirectory
} = {}) {
  const canonicalRepoRoot = resolveSafeRepositoryRoot(repoRoot);
  const output = prepareOutputDirectory(canonicalRepoRoot, repoRoot, outputDirectory);
  const lock = acquireOutputLock(output);
  let result;
  let failure;

  try {
    invalidateReadyMarker(output);
    assertLicenseAccepted(env);

    const configuredRoot = sdkRoot ?? env.MLC_LIVE2D_SDK_ROOT;
    const verification = verifySdk({
      sdkRoot: configuredRoot,
      release,
      env,
      repoRoot: canonicalRepoRoot
    });
    const packageRoot = resolveVerifiedPackageRoot(configuredRoot, verification.sdkBasename);
    assertXcconfigSafePath(packageRoot);

    const finalVerification = verifySdk({
      sdkRoot: packageRoot,
      release,
      env,
      repoRoot: canonicalRepoRoot
    });
    assertStableVerification(verification, finalVerification, release);

    const outputs = createOutputContents(packageRoot, finalVerification);
    assertSafeOutputTargets(output);
    atomicWrite(output, outputFileNames.manifest, outputs.manifest);
    atomicWrite(output, outputFileNames.androidCmake, outputs.androidCmake);
    atomicWrite(output, outputFileNames.iosXcconfig, outputs.iosXcconfig);
    atomicWrite(output, outputFileNames.ready, outputs.ready);

    result = {
      schemaVersion: 1,
      ok: true,
      mode: finalVerification.mode,
      fingerprint: finalVerification.fingerprint,
      basename: finalVerification.sdkBasename,
      releaseTrustVerified: finalVerification.releaseTrustVerified,
      outputs: [
        outputFileNames.manifest,
        outputFileNames.androidCmake,
        outputFileNames.iosXcconfig,
        outputFileNames.ready
      ]
    };
  } catch (error) {
    failure = normalizeConfigurationError(error);
    bestEffortInvalidateReadyMarker(output);
  }

  try {
    releaseOutputLock(output, lock);
  } catch {
    bestEffortInvalidateReadyMarker(output);
    failure = new SafeConfigurationError("The local configuration lock could not be released safely.");
  }

  if (failure) {
    throw failure;
  }
  return result;
}

export function runConfigureLive2dNativeSdkCli({
  argv = process.argv.slice(2),
  env = process.env,
  repoRoot = defaultRepoRoot,
  write = (value) => process.stdout.write(value)
} = {}) {
  const wantsJson = argv.includes("--json");
  let options;

  try {
    options = parseConfigureLive2dNativeSdkArgs(argv);
  } catch (error) {
    writeCliOutput(
      write,
      formatFailure(error, { json: wantsJson, release: argv.includes("--release") }),
      { env }
    );
    return 1;
  }

  try {
    const result = configureLive2dNativeSdk({
      sdkRoot: options.sdkRoot,
      release: options.release,
      env,
      repoRoot
    });
    writeCliOutput(write, formatSuccess(result, { json: options.json }), {
      env,
      sdkRoot: options.sdkRoot ?? env.MLC_LIVE2D_SDK_ROOT
    });
    return 0;
  } catch (error) {
    writeCliOutput(write, formatFailure(error, { json: options.json, release: options.release }), {
      env,
      sdkRoot: options.sdkRoot ?? env.MLC_LIVE2D_SDK_ROOT
    });
    return 1;
  }
}

function resolveSafeRepositoryRoot(repoRoot) {
  if (typeof repoRoot !== "string" || !isAbsolute(repoRoot)) {
    throw new SafeConfigurationError("Repository root must be an absolute directory path.");
  }
  const inspection = inspectPath(repoRoot);
  if (inspection === "symlink") {
    throw new SafeConfigurationError("Repository root must not be a symbolic link.");
  }
  if (inspection !== "directory") {
    throw new SafeConfigurationError("Repository root must be an existing directory.");
  }
  try {
    return realpathSync(repoRoot);
  } catch {
    throw new SafeConfigurationError("Repository root could not be resolved safely.");
  }
}

function prepareOutputDirectory(canonicalRepoRoot, configuredRepoRoot, outputDirectory) {
  const canonicalOutput = join(canonicalRepoRoot, ...outputRelativeParts);
  if (outputDirectory !== undefined) {
    if (typeof outputDirectory !== "string") {
      throw new SafeConfigurationError("Output directory must use the fixed repository artifact path.");
    }
    const requested = resolve(outputDirectory);
    const configuredDefault = resolve(configuredRepoRoot, ...outputRelativeParts);
    if (requested !== canonicalOutput && requested !== configuredDefault) {
      throw new SafeConfigurationError("Output directory must use the fixed repository artifact path.");
    }
  }

  const artifactsRoot = join(canonicalRepoRoot, outputRelativeParts[0]);
  ensureDirectory(artifactsRoot, "Artifact root");
  ensureDirectory(canonicalOutput, "Live2D configuration output");

  let canonicalArtifactsRoot;
  let canonicalOutputRoot;
  try {
    canonicalArtifactsRoot = realpathSync(artifactsRoot);
    canonicalOutputRoot = realpathSync(canonicalOutput);
  } catch {
    throw new SafeConfigurationError("Live2D configuration output could not be resolved safely.");
  }
  if (canonicalArtifactsRoot !== artifactsRoot || canonicalOutputRoot !== canonicalOutput) {
    throw new SafeConfigurationError("Live2D configuration output must not traverse symbolic links.");
  }

  const stats = safeLstat(canonicalOutput);
  if (!stats?.isDirectory() || stats.isSymbolicLink()) {
    throw new SafeConfigurationError("Live2D configuration output is not a safe directory.");
  }
  return { path: canonicalOutput, device: stats.dev, inode: stats.ino };
}

function ensureDirectory(path, label) {
  const inspection = inspectPath(path);
  if (inspection === "missing") {
    try {
      mkdirSync(path, { mode: 0o700 });
    } catch {
      throw new SafeConfigurationError(`${label} could not be created safely.`);
    }
  } else if (inspection === "symlink") {
    throw new SafeConfigurationError(`${label} must not be a symbolic link.`);
  } else if (inspection !== "directory") {
    throw new SafeConfigurationError(`${label} must be a directory.`);
  }

  if (inspectPath(path) !== "directory") {
    throw new SafeConfigurationError(`${label} could not be validated safely.`);
  }
}

function acquireOutputLock(output) {
  assertOutputDirectoryIdentity(output);
  const lockPath = join(output.path, lockFileName);
  const inspection = inspectPath(lockPath);
  if (inspection === "symlink") {
    throw new SafeConfigurationError("The local configuration lock must not be a symbolic link.");
  }
  if (inspection !== "missing") {
    throw new SafeConfigurationError("Another Live2D SDK configuration is already in progress.");
  }

  let descriptor;
  try {
    descriptor = openSync(
      lockPath,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        (constants.O_NOFOLLOW ?? 0),
      0o600
    );
    fchmodMode(descriptor);
    fsyncSync(descriptor);
  } catch {
    if (descriptor !== undefined) {
      closeQuietly(descriptor);
    }
    throw new SafeConfigurationError("The local configuration lock could not be acquired safely.");
  }
  closeSync(descriptor);
  return { path: lockPath };
}

function releaseOutputLock(output, lock) {
  assertOutputDirectoryIdentity(output);
  const inspection = inspectPath(lock.path);
  if (inspection !== "file") {
    if (inspection === "symlink") {
      unlinkQuietly(lock.path);
    }
    throw new SafeConfigurationError("The local configuration lock changed unexpectedly.");
  }
  unlinkSync(lock.path);
  fsyncDirectory(output.path);
}

function invalidateReadyMarker(output) {
  assertOutputDirectoryIdentity(output);
  const readyPath = join(output.path, outputFileNames.ready);
  const inspection = inspectPath(readyPath);
  if (inspection === "missing") {
    return;
  }
  if (inspection === "symlink") {
    unlinkSync(readyPath);
    fsyncDirectory(output.path);
    throw new SafeConfigurationError("The ready marker must not be a symbolic link.");
  }
  if (inspection !== "file") {
    throw new SafeConfigurationError("The ready marker is not a regular file.");
  }
  unlinkSync(readyPath);
  fsyncDirectory(output.path);
}

function bestEffortInvalidateReadyMarker(output) {
  try {
    invalidateReadyMarker(output);
  } catch {
    // A missing or unsafe marker is never treated as readiness.
  }
}

function assertLicenseAccepted(env) {
  if (env.MLC_LIVE2D_SDK_LICENSE_ACCEPTED !== "1") {
    throw new SafeConfigurationError("MLC_LIVE2D_SDK_LICENSE_ACCEPTED=1 is required.");
  }
}

function verifySdk({ sdkRoot, release, env, repoRoot }) {
  let report;
  try {
    report = verifyLive2dNativeSdk({ sdkRoot, release, env, repoRoot });
  } catch {
    throw new SafeConfigurationError("Live2D Native SDK verification failed unexpectedly.");
  }
  if (!report?.ok) {
    throw new SafeConfigurationError(
      "Live2D Native SDK verification failed.",
      sanitizeVerificationErrors(report?.errors, sdkRoot, env.MLC_LIVE2D_PUBLICATION_LICENSE_ID)
    );
  }
  if (
    !sha256Pattern.test(report.fingerprint) ||
    typeof report.sdkBasename !== "string" ||
    report.sdkBasename.length === 0 ||
    /[\0\r\n]/u.test(report.sdkBasename) ||
    (release && report.releaseTrustVerified !== true)
  ) {
    throw new SafeConfigurationError("Live2D Native SDK verification returned an invalid result.");
  }
  return report;
}

function resolveVerifiedPackageRoot(configuredRoot, verifiedBasename) {
  if (typeof configuredRoot !== "string" || !isAbsolute(configuredRoot)) {
    throw new SafeConfigurationError("SDK root must be an absolute path.");
  }
  if (inspectPath(configuredRoot) !== "directory") {
    throw new SafeConfigurationError("SDK root must be an existing non-symbolic-link directory.");
  }

  let canonicalConfiguredRoot;
  try {
    canonicalConfiguredRoot = realpathSync(configuredRoot);
  } catch {
    throw new SafeConfigurationError("SDK root could not be resolved safely.");
  }

  let packageRoot = canonicalConfiguredRoot;
  if (!hasSafeCoreAndFramework(packageRoot)) {
    packageRoot = join(canonicalConfiguredRoot, verifiedBasename);
  }
  if (basename(packageRoot) !== verifiedBasename || inspectPath(packageRoot) !== "directory") {
    throw new SafeConfigurationError("Verified SDK package root could not be resolved safely.");
  }

  let canonicalPackageRoot;
  try {
    canonicalPackageRoot = realpathSync(packageRoot);
  } catch {
    throw new SafeConfigurationError("Verified SDK package root could not be resolved safely.");
  }
  if (canonicalPackageRoot !== packageRoot || !hasSafeCoreAndFramework(canonicalPackageRoot)) {
    throw new SafeConfigurationError("Verified SDK package root must not traverse symbolic links.");
  }
  return canonicalPackageRoot;
}

function hasSafeCoreAndFramework(path) {
  return inspectPath(join(path, "Core")) === "directory" && inspectPath(join(path, "Framework")) === "directory";
}

function assertXcconfigSafePath(path) {
  if (
    !isAbsolute(path) ||
    path.trim() !== path ||
    /[\0\r\n\\$]/u.test(path) ||
    path.includes("//")
  ) {
    throw new SafeConfigurationError("SDK root cannot be represented safely in an xcconfig value.");
  }
}

function assertStableVerification(initial, final, release) {
  if (
    initial.schemaVersion !== final.schemaVersion ||
    initial.mode !== final.mode ||
    initial.sdkBasename !== final.sdkBasename ||
    initial.fingerprint !== final.fingerprint ||
    initial.releaseTrustVerified !== final.releaseTrustVerified ||
    (release && final.releaseTrustVerified !== true)
  ) {
    throw new SafeConfigurationError("The verified SDK changed while configuration was being generated.");
  }
}

function createOutputContents(packageRoot, report) {
  const linkedSourceTree = normalizeLinkedSourceTree(report.linkedSourceTree);
  const androidCoreBindings = normalizeAndroidCoreBindings(report.requiredArtifacts);
  const metadata = {
    schemaVersion: 2,
    mode: report.mode,
    sdkRoot: packageRoot,
    fingerprint: report.fingerprint,
    basename: report.sdkBasename,
    releaseTrustVerified: report.releaseTrustVerified,
    linkedSourceTree,
    androidCoreBindings,
    iosCoreBindings: getIosCoreBindings(report)
  };
  const cmakeRoot = cmakeBracketArgument(packageRoot);
  const manifest = `${JSON.stringify(metadata, null, 2)}\n`;
  const androidCmake = [
      "# Generated by configure-live2d-native-sdk.mjs. Do not commit.",
      "set(MLC_LIVE2D_NATIVE_SDK_VERIFIED TRUE)",
      `set(MLC_LIVE2D_NATIVE_SDK_MODE "${report.mode}")`,
      `set(MLC_LIVE2D_NATIVE_SDK_RELEASE_TRUST_VERIFIED ${report.releaseTrustVerified ? "TRUE" : "FALSE"})`,
      `set(MLC_LIVE2D_NATIVE_SDK_ROOT ${cmakeRoot})`,
      `set(MLC_LIVE2D_NATIVE_SDK_FINGERPRINT \"${report.fingerprint}\")`,
      `set(MLC_LIVE2D_NATIVE_LINKED_SOURCE_TREE_SHA256 \"${linkedSourceTree.sha256}\")`,
      `set(MLC_LIVE2D_NATIVE_LINKED_SOURCE_TREE_FILE_COUNT ${linkedSourceTree.fileCount})`,
      `set(MLC_LIVE2D_NATIVE_LINKED_SOURCE_TREE_TOTAL_SIZE ${linkedSourceTree.totalSize})`,
      `set(MLC_LIVE2D_NATIVE_ANDROID_SUPPORTED_ABIS \"${androidCoreBindings.map(({ abi }) => abi).join(";")}\")`,
      ...androidCoreBindings.flatMap((binding) => {
        const token = binding.abi.replaceAll("-", "_");
        return [
          `set(MLC_LIVE2D_NATIVE_ANDROID_CORE_${token}_RELATIVE_PATH ${cmakeBracketArgument(binding.relativePath)})`,
          `set(MLC_LIVE2D_NATIVE_ANDROID_CORE_${token}_SHA256 \"${binding.sha256}\")`,
          `set(MLC_LIVE2D_NATIVE_ANDROID_CORE_${token}_SIZE ${binding.size})`
        ];
      }),
      ""
    ].join("\n");
  const iosXcconfig = [
      "// Generated by configure-live2d-native-sdk.mjs. Do not commit.",
      "MLC_LIVE2D_NATIVE_SDK_VERIFIED = YES",
      `MLC_LIVE2D_NATIVE_SDK_MODE = ${report.mode}`,
      `MLC_LIVE2D_NATIVE_SDK_RELEASE_TRUST_VERIFIED = ${report.releaseTrustVerified ? "YES" : "NO"}`,
      `MLC_LIVE2D_NATIVE_SDK_ROOT = ${packageRoot}`,
      `MLC_LIVE2D_NATIVE_SDK_FINGERPRINT = ${report.fingerprint}`,
      `MLC_LIVE2D_NATIVE_LINKED_SOURCE_TREE_SHA256 = ${linkedSourceTree.sha256}`,
      ...metadata.iosCoreBindings.flatMap(({ platform, relativePath, sha256, size }) => {
        const prefix = `MLC_LIVE2D_NATIVE_IOS_CORE_${platform.replaceAll("-", "_")}`;
        return [
          `${prefix}_RELATIVE_PATH = ${relativePath}`,
          `${prefix}_SHA256 = ${sha256}`,
          `${prefix}_SIZE = ${size}`
        ];
      }),
      ""
    ].join("\n");
  const ready = {
    schemaVersion: 3,
    mode: metadata.mode,
    fingerprint: metadata.fingerprint,
    basename: metadata.basename,
    releaseTrustVerified: metadata.releaseTrustVerified,
    sdkRootSha256: sha256Text(packageRoot),
    linkedSourceTreeSha256: linkedSourceTree.sha256,
    linkedSourceTreeFileCount: linkedSourceTree.fileCount,
    linkedSourceTreeTotalSize: linkedSourceTree.totalSize,
    manifestSha256: sha256Text(manifest),
    androidCmakeSha256: sha256Text(androidCmake),
    iosXcconfigSha256: sha256Text(iosXcconfig)
  };

  return {
    manifest,
    androidCmake,
    iosXcconfig,
    ready: `${JSON.stringify(ready, null, 2)}\n`
  };
}

function normalizeLinkedSourceTree(value) {
  if (
    !value ||
    !Number.isSafeInteger(value.fileCount) ||
    value.fileCount < 1 ||
    !Number.isSafeInteger(value.totalSize) ||
    value.totalSize < 1 ||
    !sha256Pattern.test(value.sha256)
  ) {
    throw new SafeConfigurationError("Verified SDK linked source metadata is invalid.");
  }
  return {
    fileCount: value.fileCount,
    totalSize: value.totalSize,
    sha256: value.sha256
  };
}

function normalizeAndroidCoreBindings(requiredArtifacts) {
  const expectedAbis = ["arm64-v8a", "x86", "x86_64"];
  const artifacts = Array.isArray(requiredArtifacts) ? requiredArtifacts : [];
  return expectedAbis.map((abi) => {
    const artifact = artifacts.find((candidate) => candidate?.id === `android-${abi}`);
    const expectedPrefix = new RegExp(`^Core/(?:lib|dll)/android/${abi}/`, "u");
    if (
      !artifact ||
      typeof artifact.relativePath !== "string" ||
      !expectedPrefix.test(artifact.relativePath) ||
      /[\\|;\r\n]/u.test(artifact.relativePath) ||
      !Number.isSafeInteger(artifact.size) ||
      artifact.size < 1 ||
      !sha256Pattern.test(artifact.sha256)
    ) {
      throw new SafeConfigurationError(`Verified SDK Android ${abi} Core binding is invalid.`);
    }
    return {
      abi,
      relativePath: artifact.relativePath,
      size: artifact.size,
      sha256: artifact.sha256
    };
  });
}

function sha256Text(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function cmakeBracketArgument(value) {
  let equals = "==";
  while (value.includes(`]${equals}]`)) {
    equals += "=";
  }
  return `[${equals}[${value}]${equals}]`;
}

function assertSafeOutputTargets(output) {
  for (const fileName of Object.values(outputFileNames)) {
    assertOutputDirectoryIdentity(output);
    const inspection = inspectPath(join(output.path, fileName));
    if (inspection !== "missing" && inspection !== "file") {
      throw new SafeConfigurationError("A generated output target is not a safe regular file.");
    }
  }
}

function atomicWrite(output, fileName, contents) {
  assertOutputDirectoryIdentity(output);
  const targetPath = join(output.path, fileName);
  const targetInspection = inspectPath(targetPath);
  if (targetInspection !== "missing" && targetInspection !== "file") {
    throw new SafeConfigurationError("A generated output target is not a safe regular file.");
  }

  const buffer = Buffer.from(contents, "utf8");
  let temporaryPath;
  let descriptor;
  try {
    for (let attempt = 0; attempt < 64; attempt += 1) {
      const candidate = join(output.path, `.${fileName}.${process.pid}.${attempt}.tmp`);
      try {
        descriptor = openSync(
          candidate,
          constants.O_WRONLY |
            constants.O_CREAT |
            constants.O_EXCL |
            (constants.O_NOFOLLOW ?? 0),
          0o600
        );
        temporaryPath = candidate;
        break;
      } catch (error) {
        if (error?.code !== "EEXIST") {
          throw error;
        }
      }
    }
    if (descriptor === undefined || temporaryPath === undefined) {
      throw new Error("temporary output unavailable");
    }

    fchmodMode(descriptor);
    writeBuffer(descriptor, buffer);
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;

    assertOutputDirectoryIdentity(output);
    const finalInspection = inspectPath(targetPath);
    if (finalInspection !== "missing" && finalInspection !== "file") {
      throw new Error("unsafe output target");
    }
    renameSync(temporaryPath, targetPath);
    temporaryPath = undefined;
    try {
      chmodSync(targetPath, 0o600);
    } catch (error) {
      if (process.platform !== "win32") {
        throw error;
      }
    }
    fsyncDirectory(output.path);
  } catch {
    throw new SafeConfigurationError("A local Live2D configuration file could not be written atomically.");
  } finally {
    if (descriptor !== undefined) {
      closeQuietly(descriptor);
    }
    if (temporaryPath !== undefined) {
      unlinkQuietly(temporaryPath);
    }
  }
}

function writeBuffer(descriptor, buffer) {
  let offset = 0;
  while (offset < buffer.length) {
    const bytesWritten = writeSync(descriptor, buffer, offset, buffer.length - offset);
    if (bytesWritten <= 0) {
      throw new Error("short write");
    }
    offset += bytesWritten;
  }
}

function fchmodMode(descriptor) {
  try {
    fchmodSync(descriptor, 0o600);
  } catch (error) {
    if (process.platform !== "win32") {
      throw error;
    }
  }
}

function fsyncDirectory(path) {
  let descriptor;
  try {
    descriptor = openSync(path, constants.O_RDONLY | (constants.O_DIRECTORY ?? 0));
    fsyncSync(descriptor);
  } catch {
    // Some filesystems do not support directory fsync; file fsync still applies.
  } finally {
    if (descriptor !== undefined) {
      closeQuietly(descriptor);
    }
  }
}

function assertOutputDirectoryIdentity(output) {
  const stats = safeLstat(output.path);
  if (
    !stats?.isDirectory() ||
    stats.isSymbolicLink() ||
    stats.dev !== output.device ||
    stats.ino !== output.inode
  ) {
    throw new SafeConfigurationError("Live2D configuration output changed unexpectedly.");
  }
}

function inspectPath(path) {
  const stats = safeLstat(path);
  if (!stats) {
    return "missing";
  }
  if (stats.isSymbolicLink()) {
    return "symlink";
  }
  if (stats.isDirectory()) {
    return "directory";
  }
  return stats.isFile() ? "file" : "other";
}

function safeLstat(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
      return null;
    }
    throw new SafeConfigurationError("A local configuration path could not be inspected safely.");
  }
}

function sanitizeVerificationErrors(errors, sdkRoot, publicationLicenseId) {
  if (!Array.isArray(errors)) {
    return [];
  }
  const secrets = [sdkRoot, publicationLicenseId]
    .filter((value) => typeof value === "string" && value.length > 0)
    .flatMap((value) => [value, value.trim()])
    .filter(Boolean);

  return errors.map((error) => {
    let message = typeof error === "string" ? error : "SDK verification failed.";
    for (const secret of secrets) {
      message = message.split(secret).join("[redacted]");
    }
    message = message.replace(/(^|[\s("'=])\/(?:[^\s\r\n"'<>]+)/gu, "$1[redacted-path]");
    message = message.replace(/(^|[\s("'=])[A-Za-z]:\\(?:[^\s\r\n"'<>]+)/gu, "$1[redacted-path]");
    return message;
  });
}

function normalizeConfigurationError(error) {
  return error instanceof SafeConfigurationError
    ? error
    : new SafeConfigurationError("Unexpected Live2D SDK configuration failure.");
}

function formatSuccess(result, { json }) {
  if (json) {
    return JSON.stringify(result);
  }
  const lines = [
    "PASS: Live2D Native SDK local build configuration",
    `Mode: ${result.mode}`,
    `SDK: ${result.basename}`,
    `Fingerprint SHA-256: ${result.fingerprint}`
  ];
  if (result.releaseTrustVerified) {
    lines.push("Release trust: verified");
  }
  return lines.join("\n");
}

function formatFailure(error, { json, release }) {
  const safeError = normalizeConfigurationError(error);
  const report = {
    schemaVersion: 1,
    ok: false,
    mode: release ? "release" : "development",
    errors: [safeError.message, ...safeError.details]
  };
  if (json) {
    return JSON.stringify(report);
  }
  return [
    "FAIL: Live2D Native SDK local build configuration",
    `Mode: ${report.mode}`,
    ...report.errors.map((message) => `Error: ${message}`)
  ].join("\n");
}

function writeCliOutput(write, value, { env, sdkRoot } = {}) {
  const secrets = [
    sdkRoot,
    env?.MLC_LIVE2D_SDK_ROOT,
    env?.MLC_LIVE2D_PUBLICATION_LICENSE_ID
  ]
    .filter((secret) => typeof secret === "string" && secret.length > 0)
    .flatMap((secret) => [secret, secret.trim()])
    .filter(Boolean);
  let safeValue = value;
  for (const secret of secrets) {
    const representations = [secret];
    try {
      representations.push(JSON.stringify(secret).slice(1, -1));
    } catch {
      // The raw representation remains covered.
    }
    for (const representation of new Set(representations.filter(Boolean))) {
      safeValue = safeValue.split(representation).join("[redacted]");
    }
  }
  write(`${safeValue}\n`);
}

function closeQuietly(descriptor) {
  try {
    closeSync(descriptor);
  } catch {
    // Best-effort cleanup only.
  }
}

function unlinkQuietly(path) {
  try {
    unlinkSync(path);
  } catch {
    // Best-effort cleanup only.
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runConfigureLive2dNativeSdkCli();
}
