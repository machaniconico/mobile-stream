// PR 6 acceptance tests, SPEC section 8.11 (IW-1 .. IW-3): static wiring of the iOS import entry point and the default-off flags.
// These checks run on every OS (no Swift toolchain needed).
//
// Run with either runner:
//   npm test -- scripts/native-ios-layered-rig-import-wiring.test.mjs
//   node --test scripts/native-ios-layered-rig-import-wiring.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const runner = process.env.VITEST ? await import("vitest") : await import("node:test");
const { describe, it } = runner;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");

const sceneStoreSwift = read("ios", "MobileLiveCaster", "LiveCasterSceneStore.swift");
const sceneStoreBridge = read("ios", "MobileLiveCaster", "LiveCasterSceneStoreBridge.m");
const project = read("ios", "MobileLiveCaster.xcodeproj", "project.pbxproj");
const buildGradle = read("android", "app", "build.gradle");

const countOf = (text, needle) => text.split(needle).length - 1;

describe("native iOS layered-rig import wiring", () => {
  it("exposes pickLayeredRigPackage on the scene store", () => {
    assert.ok(
      sceneStoreSwift.includes("@objc(pickLayeredRigPackage:resolver:rejecter:)"),
      "LiveCasterSceneStore.swift must declare @objc(pickLayeredRigPackage:resolver:rejecter:)"
    );
    assert.match(
      sceneStoreBridge,
      /RCT_EXTERN_METHOD\(\s*pickLayeredRigPackage:\(NSArray \*\)\w+\s+resolver:\(RCTPromiseResolveBlock\)resolve\s+rejecter:\(RCTPromiseRejectBlock\)reject\)/,
      "LiveCasterSceneStoreBridge.m must declare the matching RCT_EXTERN_METHOD"
    );
  });

  it("keeps the existing prepare and discard entry points", () => {
    assert.ok(sceneStoreSwift.includes("@objc(prepareLayeredRigPackage:retainPackageIds:resolver:rejecter:)"));
    assert.ok(sceneStoreSwift.includes("@objc(discardLayeredRigPackage:resolver:rejecter:)"));
    assert.match(
      sceneStoreBridge,
      /RCT_EXTERN_METHOD\(\s*prepareLayeredRigPackage:\(NSString \*\)sourceURI\s+retainPackageIds:\(NSArray \*\)retainPackageIds\s+resolver:\(RCTPromiseResolveBlock\)resolve\s+rejecter:\(RCTPromiseRejectBlock\)reject\)/
    );
    assert.match(
      sceneStoreBridge,
      /RCT_EXTERN_METHOD\(\s*discardLayeredRigPackage:\(NSString \*\)packageId\s+resolver:\(RCTPromiseResolveBlock\)resolve\s+rejecter:\(RCTPromiseRejectBlock\)reject\)/
    );
  });

  it("keeps both build flags off by default", () => {
    assert.equal(countOf(project, "LIVECASTER_LAYERED_RIG_ENABLED = NO;"), 2, "both iOS build configurations must keep the flag off");
    assert.equal(countOf(project, "LIVECASTER_LAYERED_RIG_ENABLED = YES;"), 0, "no iOS build configuration may enable the flag");
    assert.ok(
      buildGradle.includes(
        'buildConfigField "boolean", "LAYERED_RIG_ENABLED", (project.findProperty("liveCasterLayeredRigEnabled")?.toString()?.trim() == "true").toString()'
      ),
      "android/app/build.gradle must keep the LAYERED_RIG_ENABLED line unchanged"
    );
  });
});
