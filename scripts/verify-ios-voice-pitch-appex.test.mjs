// R3 acceptance tests for scripts/verify-ios-voice-pitch-appex.mjs (SPEC section 6.6, V1-V5).
// Written before the implementation; do not edit after the criteria are locked.
//
// CLI contract under test: node scripts/verify-ios-voice-pitch-appex.mjs --expect=signalsmith|no-signalsmith --app=<.app path>
// The script inspects the app executable and every Mach-O under PlugIns/*.appex byte-wise. The tests build synthetic
// bundles in a temporary directory, so no Xcode build is needed.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(repoRoot, "scripts/verify-ios-voice-pitch-appex.mjs");

const MARKER = "mlc-voice-pitch-signalsmith-bridge";
const BRIDGE_SYMBOL = "MlcVoicePitchEngine";
const HOST_NAME = "MobileLiveCaster";
const EXTENSION_NAME = "MobileLiveCasterBroadcastUpload";

const fixtureRoot = mkdtempSync(join(tmpdir(), "verify-ios-voice-pitch-appex-test-"));
let bundleCounter = 0;

afterAll(() => {
  rmSync(fixtureRoot, { recursive: true, force: true });
});

// 64-bit little-endian Mach-O magic (0xfeedfacf) followed by padding and an optional ASCII payload.
function machO(payload = "") {
  const header = Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0x00, 0x00, 0x01]);
  return Buffer.concat([header, Buffer.alloc(64), Buffer.from(`\0${payload}\0`, "utf8"), Buffer.alloc(64)]);
}

function infoPlist(executable) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0"><dict>',
    `<key>CFBundleExecutable</key><string>${executable}</string>`,
    "</dict></plist>",
    ""
  ].join("\n");
}

// Builds `<root>/<n>/MobileLiveCaster.app` with an optional app executable and extension executable.
function makeBundle({ host, extension, extraFiles = {}, withExtension = true } = {}) {
  bundleCounter += 1;
  const app = join(fixtureRoot, String(bundleCounter), "MobileLiveCaster.app");
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, "Info.plist"), infoPlist(HOST_NAME));
  if (host !== undefined) writeFileSync(join(app, HOST_NAME), host);
  if (withExtension) {
    const appex = join(app, "PlugIns", `${EXTENSION_NAME}.appex`);
    mkdirSync(appex, { recursive: true });
    writeFileSync(join(appex, "Info.plist"), infoPlist(EXTENSION_NAME));
    if (extension !== undefined) writeFileSync(join(appex, EXTENSION_NAME), extension);
  }
  for (const [relative, contents] of Object.entries(extraFiles)) {
    const path = join(app, relative);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
  }
  return app;
}

function run(args) {
  expect(existsSync(script), "scripts/verify-ios-voice-pitch-appex.mjs must exist").toBe(true);
  const result = spawnSync(process.execPath, [script, ...args], { cwd: repoRoot, encoding: "utf8", timeout: 60_000 });
  expect(result.error, "the verifier must start").toBeUndefined();
  expect(result.signal, "the verifier must not be killed").toBeNull();
  return result;
}

const verify = (expectation, app) => run([`--expect=${expectation}`, `--app=${app}`]);
const detail = (result) => `status=${result.status}\nstdout=${result.stdout}\nstderr=${result.stderr}`;

describe("verify ios voice pitch appex", () => {
  it("no-signalsmith passes when neither binary carries the bridge", () => {
    const app = makeBundle({ host: machO("host code"), extension: machO("extension code without the bridge") });
    const result = verify("no-signalsmith", app);
    expect(result.status, detail(result)).toBe(0);
  });

  it("no-signalsmith fails on the bridge marker or bridge symbols", () => {
    const withMarker = makeBundle({ host: machO("host"), extension: machO(`extension ${MARKER}`) });
    const markerResult = verify("no-signalsmith", withMarker);
    expect(markerResult.status, detail(markerResult)).not.toBe(0);

    const withSymbol = makeBundle({ host: machO("host"), extension: machO(`_${BRIDGE_SYMBOL}Create`) });
    const symbolResult = verify("no-signalsmith", withSymbol);
    expect(symbolResult.status, detail(symbolResult)).not.toBe(0);

    const withBoth = makeBundle({ host: machO("host"), extension: machO(`${MARKER} ${BRIDGE_SYMBOL}`) });
    const bothResult = verify("no-signalsmith", withBoth);
    expect(bothResult.status, detail(bothResult)).not.toBe(0);
  });

  it("signalsmith requires the marker in the extension executable", () => {
    const withMarker = makeBundle({ host: machO("host"), extension: machO(`extension ${MARKER}`) });
    const passing = verify("signalsmith", withMarker);
    expect(passing.status, detail(passing)).toBe(0);

    const withoutMarker = makeBundle({ host: machO("host"), extension: machO("extension without the marker") });
    const failing = verify("signalsmith", withoutMarker);
    expect(failing.status, detail(failing)).not.toBe(0);
  });

  it("the host executable must never carry the marker", () => {
    for (const expectation of ["no-signalsmith", "signalsmith"]) {
      const extension = expectation === "signalsmith" ? machO(`extension ${MARKER}`) : machO("extension");
      const app = makeBundle({ host: machO(`host leaked ${MARKER}`), extension });
      const result = verify(expectation, app);
      expect(result.status, `${expectation}\n${detail(result)}`).not.toBe(0);
    }
  });

  it("a missing app or extension is an error and non-mach-o files are ignored", () => {
    const missing = verify("no-signalsmith", join(fixtureRoot, "does-not-exist", "MobileLiveCaster.app"));
    expect(missing.status, detail(missing)).not.toBe(0);

    const noExtension = makeBundle({ host: machO("host"), withExtension: false });
    const noExtensionResult = verify("no-signalsmith", noExtension);
    expect(noExtensionResult.status, detail(noExtensionResult)).not.toBe(0);

    const badExpectation = makeBundle({ host: machO("host"), extension: machO("extension") });
    const badExpectationResult = run(["--expect=maybe", `--app=${badExpectation}`]);
    expect(badExpectationResult.status, detail(badExpectationResult)).not.toBe(0);

    // A marker that lives only in a non-Mach-O file (a text note, a resource) is not a binary-level hit.
    const decoys = {
      "notes.txt": `${MARKER} ${BRIDGE_SYMBOL}`,
      [`PlugIns/${EXTENSION_NAME}.appex/Resources/notes.txt`]: `${MARKER} ${BRIDGE_SYMBOL}`,
      "Resources/readme.json": JSON.stringify({ marker: MARKER })
    };
    const decoyOnly = makeBundle({ host: machO("host"), extension: machO("extension"), extraFiles: decoys });
    const clean = verify("no-signalsmith", decoyOnly);
    expect(clean.status, `decoys must be ignored when none are expected\n${detail(clean)}`).toBe(0);

    const decoyNotEnough = verify("signalsmith", decoyOnly);
    expect(decoyNotEnough.status, `decoys must not satisfy the marker requirement\n${detail(decoyNotEnough)}`).not.toBe(0);
  });
});
