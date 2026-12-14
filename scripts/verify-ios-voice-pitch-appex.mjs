import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const MARKER = "mlc-voice-pitch-signalsmith-bridge";
const EXTENSION_BUNDLE = "MobileLiveCasterBroadcastUpload.appex";
// Anything that proves the bridge, the shared Signalsmith core, or its C API was linked in (I-3).
const FORBIDDEN_TOKENS = [MARKER, "MlcVoicePitchEngine", "mlc_voice_pitch_", "SignalsmithPitchShifter"];
const machOMagic = new Set(["cafebabe", "bebafeca", "cafebabf", "bfbafeca", "feedface", "cefaedfe", "feedfacf", "cffaedfe"]);
// The smallest Mach-O header (32-bit mach_header) is 28 bytes.
const MINIMUM_MACH_O_BYTES = 28;

const isMachO = (contents) => contents.length >= MINIMUM_MACH_O_BYTES && machOMagic.has(contents.subarray(0, 4).toString("hex"));

function* machOBinaries(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Unexpected symbolic link inside bundle: ${path}`);
    if (entry.isDirectory()) {
      yield* machOBinaries(path);
    } else if (entry.isFile()) {
      const contents = readFileSync(path);
      if (isMachO(contents)) yield { path, contents };
    }
  }
}

const forbiddenTokensIn = (contents) => FORBIDDEN_TOKENS.filter((token) => contents.includes(token));

function decodeXmlText(text) {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

// Reads CFBundleExecutable from an XML or binary Info.plist. Returns undefined when the key is absent.
// plutil is preferred (it only matches the top-level key, never a nested `Meta.CFBundleExecutable`); the XML
// fallback is used only when plutil is unavailable or fails (e.g. non-macOS).
function bundleExecutableName(infoPlistPath) {
  const contents = readFileSync(infoPlistPath);
  try {
    const value = execFileSync("plutil", ["-extract", "CFBundleExecutable", "raw", "-o", "-", infoPlistPath], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    });
    return value.replace(/\n$/, "");
  } catch {
    if (contents.subarray(0, 6).toString("latin1") === "bplist") {
      throw new Error(`Cannot read CFBundleExecutable from binary plist: ${infoPlistPath}`);
    }
  }
  // Comments are not content: `<key>CFBundleExecutable</key><!--x--><string>Real</string>` still declares `Real`,
  // and a commented-out key declares nothing.
  const xml = contents.toString("utf8").replace(/<!--[\s\S]*?-->/g, "");
  const match = /<key>\s*CFBundleExecutable\s*<\/key>\s*<string>([^<]*)<\/string>/.exec(xml);
  return match ? decodeXmlText(match[1]) : undefined;
}

// Resolves the extension's main executable: CFBundleExecutable when declared, otherwise `<name>.appex/<name>`.
function extensionExecutablePath(appex) {
  const infoPlist = join(appex, "Info.plist");
  // Only a synthetic appex without any Info.plist may fall back to its basename. A real Info.plist that does not
  // name an executable is an error: guessing the basename could pass on a bundle whose real binary is missing.
  let name;
  if (existsSync(infoPlist) && lstatSync(infoPlist).isFile()) {
    name = bundleExecutableName(infoPlist);
    if (name === undefined || name.trim().length === 0) {
      throw new Error(`CFBundleExecutable is missing or empty in ${infoPlist}`);
    }
  } else {
    name = basename(appex, ".appex");
  }
  if (name.length === 0 || name === "." || name === ".." || name.includes("/") || name.includes("\0")) {
    throw new Error(`Invalid extension executable name ${JSON.stringify(name)} in ${appex}`);
  }
  return join(appex, name);
}

function verify(args) {
  let expectation;
  let app;
  for (const argument of args) {
    if (argument.startsWith("--expect=")) expectation = argument.slice("--expect=".length);
    else if (argument.startsWith("--app=") && argument.length > "--app=".length) app = resolve(argument.slice("--app=".length));
    else throw new Error(`Unknown argument: ${argument}`);
  }
  if ((expectation !== "signalsmith" && expectation !== "no-signalsmith") || !app) {
    throw new Error("Usage: node scripts/verify-ios-voice-pitch-appex.mjs --expect=signalsmith|no-signalsmith --app=<MobileLiveCaster.app>");
  }
  if (!existsSync(app) || !lstatSync(app).isDirectory()) throw new Error(`App bundle is missing: ${app}`);
  const plugIns = join(app, "PlugIns");
  const appexes = existsSync(plugIns)
    ? readdirSync(plugIns, { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name.endsWith(".appex")).map((entry) => join(plugIns, entry.name))
    : [];
  if (appexes.length === 0) throw new Error(`No .appex found under ${plugIns}`);
  const broadcastExtension = join(plugIns, EXTENSION_BUNDLE);
  if (!appexes.includes(broadcastExtension)) throw new Error(`Broadcast extension ${EXTENSION_BUNDLE} is missing under ${plugIns}`);

  const errors = [];
  // Every extension must ship a real main executable; an empty or executable-less .appex proves nothing.
  const extensionExecutables = new Map();
  for (const appex of appexes) {
    const executable = extensionExecutablePath(appex);
    if (!existsSync(executable) || !lstatSync(executable).isFile()) {
      errors.push(`Extension executable is missing: ${executable}`);
      continue;
    }
    const contents = readFileSync(executable);
    if (!isMachO(contents)) {
      errors.push(`Extension executable is not a Mach-O binary: ${executable}`);
      continue;
    }
    // Xcode 16+ Debug (ENABLE_DEBUG_DYLIB=YES): the main executable is a thin stub and the real code lives in
    // `<executable>.debug.dylib` next to it.
    const bodies = [contents];
    const debugDylib = `${executable}.debug.dylib`;
    if (existsSync(debugDylib) && lstatSync(debugDylib).isFile()) {
      const dylibContents = readFileSync(debugDylib);
      if (isMachO(dylibContents)) bodies.push(dylibContents);
    }
    extensionExecutables.set(appex, bodies);
  }

  let binaryCount = 0;
  for (const binary of machOBinaries(app)) {
    binaryCount += 1;
    const inExtension = appexes.some((appex) => binary.path.startsWith(`${appex}/`));
    const found = forbiddenTokensIn(binary.contents);
    if (found.length === 0) continue;
    if (!inExtension) errors.push(`Host binary must not carry the bridge or the Signalsmith core (${found.join(", ")}): ${binary.path}`);
    else if (expectation === "no-signalsmith") errors.push(`Extension binary carries the bridge or the Signalsmith core (${found.join(", ")}): ${binary.path}`);
  }
  if (binaryCount === 0) errors.push(`No Mach-O binaries found inside ${app}`);
  if (expectation === "signalsmith") {
    const bodies = extensionExecutables.get(broadcastExtension);
    if (bodies && !bodies.some((body) => body.includes(MARKER))) {
      errors.push(`Extension executable ${extensionExecutablePath(broadcastExtension)} lacks the marker ${MARKER}.`);
    }
  }
  if (errors.length > 0) throw new Error(errors.join("\n"));
  console.log(`Verified ${expectation} app (${binaryCount} Mach-O binaries).`);
}

try {
  verify(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
