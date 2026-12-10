import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  realpathSync, renameSync, rmSync, writeFileSync
} from "node:fs";
import { availableParallelism } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  getIosCoreBindings,
  live2dNativeSdkRequiredMessage,
  verifyLive2dNativeSdk
} from "./live2d-native-sdk.mjs";

const releaseTrustMessage = "Release-trusted Live2D native SDK configuration is required.";
const changedSdkMessage = "Live2D native SDK changed after SDK verification.";
const exec = promisify(execFile);
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function assertEntry(path, type, missingMessage = live2dNativeSdkRequiredMessage) {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (entry?.isSymbolicLink()) throw new Error(`Live2D SDK configuration must not use a symbolic link: ${basename(path)}.`);
  const valid = type === "directory" ? entry?.isDirectory() : entry?.isFile();
  if (!valid) throw new Error(missingMessage);
  return entry;
}

function verifyConfiguration(repoRoot, env) {
  const artifacts = join(repoRoot, ".artifacts");
  const directory = join(artifacts, "live2d-native-sdk");
  for (const path of [repoRoot, artifacts, directory]) assertEntry(path, "directory");

  const readConfiguration = (name) => {
    const path = join(directory, name);
    const entry = assertEntry(path, "file");
    if (entry.size > 64 * 1024) throw new Error(live2dNativeSdkRequiredMessage);
    return readFileSync(path);
  };
  const ready = JSON.parse(readConfiguration("ready.json"));
  const manifestContents = readConfiguration("manifest.json");
  const xcconfig = readConfiguration("live2d-native-sdk.xcconfig");
  const manifest = JSON.parse(manifestContents);
  if (ready?.schemaVersion !== 3 || manifest?.schemaVersion !== 2 ||
      ready.manifestSha256 !== sha256(manifestContents) || ready.iosXcconfigSha256 !== sha256(xcconfig) ||
      !["development", "release"].includes(ready.mode) || !/^[a-f0-9]{64}$/u.test(ready.fingerprint) ||
      ready.releaseTrustVerified !== (ready.mode === "release") ||
      ["mode", "basename", "fingerprint", "releaseTrustVerified"].some((key) => ready[key] !== manifest[key]) ||
      typeof manifest.sdkRoot !== "string" || !isAbsolute(manifest.sdkRoot) ||
      ready.sdkRootSha256 !== sha256(manifest.sdkRoot)) {
    throw new Error(live2dNativeSdkRequiredMessage);
  }
  if (env.MLC_LIVE2D_NATIVE_SDK_ROOT !== undefined && env.MLC_LIVE2D_NATIVE_SDK_ROOT !== manifest.sdkRoot) {
    throw new Error(live2dNativeSdkRequiredMessage);
  }

  const requiresReleaseTrust = /^release$/iu.test(env.CONFIGURATION ?? "");
  if (requiresReleaseTrust && !ready.releaseTrustVerified) throw new Error(releaseTrustMessage);
  if (realpathSync(manifest.sdkRoot) !== manifest.sdkRoot) {
    throw new Error("Verified Live2D SDK root must not traverse symbolic links.");
  }
  // Reuse the configure-side verifier so added files, symlinks and both Core slices
  // use the same rules and fingerprint as the marker.
  const verificationEnv = { ...env, MLC_LIVE2D_SDK_LICENSE_ACCEPTED: "1" };
  const report = verifyLive2dNativeSdk({ sdkRoot: manifest.sdkRoot, repoRoot, env: verificationEnv });
  const tree = report.linkedSourceTree;
  if (!report.ok || report.fingerprint !== ready.fingerprint ||
      tree.sha256 !== ready.linkedSourceTreeSha256 || tree.fileCount !== ready.linkedSourceTreeFileCount ||
      tree.totalSize !== ready.linkedSourceTreeTotalSize ||
      Object.keys(tree).some((key) => tree[key] !== manifest.linkedSourceTree?.[key])) {
    throw new Error(changedSdkMessage);
  }
  const bindings = getIosCoreBindings(report);
  if (JSON.stringify(bindings) !== JSON.stringify(manifest.iosCoreBindings)) throw new Error(changedSdkMessage);
  if (ready.releaseTrustVerified) {
    const trusted = verifyLive2dNativeSdk({
      sdkRoot: manifest.sdkRoot, release: true, repoRoot, env: verificationEnv
    });
    if (!trusted.ok || !trusted.releaseTrustVerified || trusted.fingerprint !== ready.fingerprint) {
      throw new Error(releaseTrustMessage);
    }
  }
  return manifest;
}

function* walk(root) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isSymbolicLink()) throw new Error(changedSdkMessage);
    if (entry.isDirectory()) yield* walk(path);
    else if (entry.isFile()) yield path;
  }
}

async function parallel(items, worker) {
  let index = 0;
  const workers = Array.from({ length: Math.min(items.length, availableParallelism(), 8) }, async () => {
    while (index < items.length) {
      const current = index++;
      await worker(items[current], current);
    }
  });
  const results = await Promise.allSettled(workers);
  const failure = results.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;
}

function shaderJobs() {
  const jobs = ["MetalShaders", "VertShaderSrcBlend", "VertShaderSrcMaskedBlend"].map((name) => ({
    source: name, output: name, defines: []
  }));
  const colorModes = [
    "Normal", "Add", "AddGlow", "Darken", "Multiply", "ColorBurn", "LinearBurn", "Lighten",
    "Screen", "ColorDodge", "Overlay", "SoftLight", "HardLight", "LinearLight", "Hue", "Color"
  ];
  const alphaModes = ["Over", "Atop", "Out", "ConjointOver", "DisjointOver"];
  // Match the Cubism blend variants loaded by name at runtime.
  for (const suffix of ["", "Mask", "MaskInverted", "MaskInvertedPremultipliedAlpha",
    "MaskPremultipliedAlpha", "PremultipliedAlpha"]) {
    const source = `FragShaderSrc${suffix}Blend`;
    for (const [color, colorName] of colorModes.entries()) {
      for (const [alpha, alphaName] of alphaModes.entries()) {
        if (color === 0 && alpha === 0) continue;
        jobs.push({
          source,
          output: `${source}${colorName}${alphaName}`,
          defines: ["-D", `CSM_COLOR_BLEND_MODE=${color}`, "-D", `CSM_ALPHA_BLEND_MODE=${alpha}`]
        });
      }
    }
  }
  return jobs;
}

async function build(repoRoot, env) {
  const manifest = verifyConfiguration(repoRoot, env);
  const { PLATFORM_NAME: platform, DERIVED_FILE_DIR: derived, TARGET_BUILD_DIR: products,
    UNLOCALIZED_RESOURCES_FOLDER_PATH: resources } = env;
  const binding = manifest.iosCoreBindings.find(({ platform: slice }) =>
    slice === (platform === "iphonesimulator" ? "iphonesimulator-arm64" : platform));
  if (!binding || env.ARCHS?.trim() !== "arm64") {
    throw new Error("The verified iOS Live2D Core supports arm64 iphoneos and arm64 iphonesimulator builds.");
  }
  if (!isAbsolute(derived ?? "") || !isAbsolute(products ?? "") || !resources || isAbsolute(resources)) {
    throw new Error("Live2D build requires Xcode derived and extension resource directories.");
  }
  const resourcePath = resolve(products, resources);
  if (!resourcePath.startsWith(`${resolve(products)}${sep}`) || !resourcePath.endsWith(".appex")) {
    throw new Error("Live2D resources must stay inside the extension build product.");
  }

  const deploymentTarget = env.IPHONEOS_DEPLOYMENT_TARGET || "15.1";
  if (!/^\d+(\.\d+){0,2}$/u.test(deploymentTarget)) throw new Error("Invalid iOS deployment target.");
  const framework = join(manifest.sdkRoot, "Framework", "src");
  const coreInclude = join(manifest.sdkRoot, "Core", "include");
  const core = join(manifest.sdkRoot, binding.relativePath);
  const metal = join(framework, "Rendering", "Metal", "Shaders");
  const simulator = platform === "iphonesimulator";
  const target = `arm64-apple-ios${deploymentTarget}${simulator ? "-simulator" : ""}`;
  const xcrun = (...args) => exec("xcrun", ["--sdk", platform, ...args], { env, maxBuffer: 8 * 1024 * 1024 });

  mkdirSync(derived, { recursive: true });
  const temporary = mkdtempSync(join(derived, "live2d-"));
  try {
    const sources = [...walk(framework)].filter((path) => {
      const local = relative(framework, path);
      if (/^Rendering\/(D3D9|D3D11|OpenGL|Vulkan)\//u.test(local)) return false;
      return local.endsWith(".cpp") || (local.startsWith("Rendering/Metal/") && local.endsWith(".mm"));
    });
    const archive = "libMLCLive2DCubism.a";
    const objects = sources.map((_, index) => join(temporary, `framework-${index}.o`));
    const { stdout } = await xcrun("--show-sdk-path");
    await parallel(sources, (source, index) => xcrun(
      "clang++", "-target", target, "-isysroot", stdout.trim(), "-std=c++17", "-O2",
      "-fno-objc-arc", "-fapplication-extension", "-I", framework, "-I", coreInclude,
      "-c", source, "-o", objects[index]
    ));
    await xcrun("libtool", "-static", "-o", join(temporary, archive), ...objects, core);

    const shaderDirectory = join(temporary, "FrameworkMetallibs");
    mkdirSync(shaderDirectory);
    await parallel(shaderJobs(), async ({ source, output, defines }) => {
      const air = join(temporary, `${output}.air`);
      await xcrun(
        "metal", simulator ? `-mios-simulator-version-min=${deploymentTarget}` : `-mios-version-min=${deploymentTarget}`,
        ...defines, "-c", join(metal, `${source}.metal`), "-o", air
      );
      await xcrun("metallib", "-o", join(shaderDirectory, `${output}.metallib`), air);
    });

    // Recheck after the tools finish and publish only outputs from a stable configuration.
    if (JSON.stringify(verifyConfiguration(repoRoot, env)) !== JSON.stringify(manifest)) {
      throw new Error(changedSdkMessage);
    }
    const header = "MLCLive2DNativeSdkConfig.h";
    writeFileSync(join(temporary, header), [
      "#pragma once",
      `#define MLC_LIVE2D_NATIVE_SDK_MODE "${manifest.mode}"`,
      `#define MLC_LIVE2D_NATIVE_SDK_FINGERPRINT "${manifest.fingerprint}"`,
      `#define MLC_LIVE2D_NATIVE_SDK_RELEASE_TRUST_VERIFIED ${Number(manifest.releaseTrustVerified)}`,
      ""
    ].join("\n"));
    renameSync(join(temporary, archive), join(derived, archive));
    renameSync(join(temporary, header), join(derived, header));
    cpSync(shaderDirectory, join(resourcePath, "FrameworkMetallibs"), { recursive: true });
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (process.env.MLC_LIVE2D_NATIVE_REQUIRED === "1") {
  try {
    let repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    for (const argument of process.argv.slice(2)) {
      if (!argument.startsWith("--repo-root=") || !isAbsolute(argument.slice("--repo-root=".length))) {
        throw new Error("Usage: node scripts/build-ios-live2d-native.mjs [--repo-root=<absolute path>]");
      }
      repoRoot = resolve(argument.slice("--repo-root=".length));
    }
    await build(repoRoot, process.env);
  } catch (error) {
    console.error(error.stderr?.trim() || error.message);
    process.exitCode = 1;
  }
}
