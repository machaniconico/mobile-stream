import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const defaultAppex = ".artifacts/ios/simulator-build/DerivedData/Build/Products/Debug-iphonesimulator/MobileLiveCasterBroadcastUpload.appex";
const machOMagic = new Set([
  "cafebabe", "bebafeca", "cafebabf", "bfbafeca", "feedface", "cefaedfe", "feedfacf", "cffaedfe"
]);

function* machOBinaries(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Unexpected symbolic link inside appex: ${path}`);
    }
    if (entry.isDirectory()) {
      yield* machOBinaries(path);
    } else if (entry.isFile()) {
      const contents = readFileSync(path);
      if (machOMagic.has(contents.subarray(0, 4).toString("hex"))) yield contents;
    }
  }
}

function verify(args) {
  let expect;
  let appex = resolve(defaultAppex);
  for (const argument of args) {
    if (argument.startsWith("--expect=")) expect = argument.slice("--expect=".length);
    else if (argument.startsWith("--appex=") && argument.length > "--appex=".length) {
      appex = resolve(argument.slice("--appex=".length));
    } else throw new Error(`Unknown argument: ${argument}`);
  }
  if (expect !== "sdk" && expect !== "no-sdk") {
    throw new Error("Usage: node scripts/verify-ios-live2d-appex.mjs --expect=sdk|no-sdk [--appex=<path>]");
  }
  if (!existsSync(appex) || !lstatSync(appex).isDirectory()) throw new Error(`App extension is missing: ${appex}`);

  let binaryCount = 0;
  let containsSdk = false;
  for (const binary of machOBinaries(appex)) {
    binaryCount++;
    if (binary.includes("csmGetVersion")) containsSdk = true;
  }
  if (binaryCount === 0) throw new Error(`No Mach-O binaries found inside ${appex}`);

  const libraries = join(appex, "FrameworkMetallibs");
  const shaders = join(libraries, "MetalShaders.metallib");
  if (expect === "no-sdk" && (containsSdk || existsSync(libraries))) {
    throw new Error("SDK-free appex contains csmGetVersion or FrameworkMetallibs.");
  }
  if (expect === "sdk" && (!containsSdk || !existsSync(shaders) || !lstatSync(shaders).isFile())) {
    throw new Error("SDK-enabled appex must contain csmGetVersion and FrameworkMetallibs/MetalShaders.metallib.");
  }
  console.log(`Verified ${expect} appex (${binaryCount} Mach-O binaries).`);
}

try {
  verify(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
