import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const workspace = resolve(import.meta.dirname, "..");
const readWorkspaceFile = (path) => readFileSync(join(workspace, path), "utf8");

const androidPackage = readWorkspaceFile(
  "android/app/src/main/java/com/mobilelivecaster/streaming/Live2DModelPackage.kt",
);
const androidNativeStore = readWorkspaceFile(
  "android/app/src/main/java/com/mobilelivecaster/streaming/Live2DPackageNativeStore.java",
);
const androidNativeStoreKotlin = readWorkspaceFile(
  "android/app/src/main/java/com/mobilelivecaster/streaming/Live2DPackageNativeStore.kt",
);
const androidImportedReferencePolicy = readWorkspaceFile(
  "android/app/src/main/java/com/mobilelivecaster/streaming/Live2DImportedPackageReferencePolicy.kt",
);
const androidNativeStoreCore = readWorkspaceFile(
  "android/app/src/main/cpp/Live2DPackageStorePosix.cpp",
);
const androidNativeStoreBridge = readWorkspaceFile(
  "android/app/src/main/cpp/Live2DPackageNativeStore.cpp",
);
const androidNativeStoreCMake = readWorkspaceFile("android/app/src/main/cpp/CMakeLists.txt");
const androidJniCMake = readWorkspaceFile("android/app/src/main/jni/CMakeLists.txt");
const androidProguardRules = readWorkspaceFile("android/app/proguard-rules.pro");
const androidSceneStore = readWorkspaceFile(
  "android/app/src/main/java/com/mobilelivecaster/streaming/SceneStoreModule.kt",
);
const androidPendingCleanupStore = readWorkspaceFile(
  "android/app/src/main/java/com/mobilelivecaster/streaming/Live2DPendingCleanupStore.kt",
);
const androidRootBuild = readWorkspaceFile("android/build.gradle");
const androidAppBuild = readWorkspaceFile("android/app/build.gradle");
const iosPackage = readWorkspaceFile(
  "ios/MobileLiveCaster/LiveCasterLive2DModelPackage.swift",
);
const iosSceneAssetFile = readWorkspaceFile(
  "ios/MobileLiveCaster/LiveCasterSceneAssetFile.swift",
);
const iosSceneStore = readWorkspaceFile("ios/MobileLiveCaster/LiveCasterSceneStore.swift");
const iosBridge = readWorkspaceFile("ios/MobileLiveCaster/LiveCasterSceneStoreBridge.m");
const iosProject = readWorkspaceFile("ios/MobileLiveCaster.xcodeproj/project.pbxproj");
const typescriptSceneStore = readWorkspaceFile("src/mobile/sceneStore.ts");
const mobileStudio = readWorkspaceFile("src/mobile/MobileStudioScreen.tsx");

const sourceSection = (source, startPattern, endPattern, label) => {
  const startIndex = source.search(startPattern);
  if (startIndex < 0) {
    throw new Error(`Could not find the start of ${label}`);
  }
  const remainder = source.slice(startIndex);
  const endIndex = remainder.search(endPattern);
  if (endIndex <= 0) {
    throw new Error(`Could not find the end of ${label}`);
  }
  return remainder.slice(0, endIndex);
};

const expectInOrder = (source, patterns, label) => {
  let cursor = 0;
  for (const pattern of patterns) {
    const flags = pattern.flags.replaceAll("g", "");
    const match = new RegExp(pattern.source, flags).exec(source.slice(cursor));
    if (!match) {
      throw new Error(`${label} is missing ordered contract ${pattern}`);
    }
    cursor += match.index + match[0].length;
  }
};

const occurrenceCount = (source, pattern) => {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  return source.match(new RegExp(pattern.source, flags))?.length ?? 0;
};

describe("native Live2D model package source contracts", () => {
  it("keeps Android API 24 imports on system-selected content trees", () => {
    expect(androidRootBuild).toMatch(/minSdkVersion\s*=\s*24\b/);
    expect(androidAppBuild).toMatch(/minSdkVersion\s+rootProject\.ext\.minSdkVersion\b/);
    expect(androidPackage).not.toMatch(/\bjava\.nio\.file\b|\.\s*toPath\s*\(/);
    expect(androidPackage).not.toContain("FileInputStream");

    const importPackage = sourceSection(
      androidPackage,
      /\bfun\s+import\s*\(/,
      /\n\s*fun\s+discard\s*\(/,
      "Android import",
    );
    expect(importPackage).toMatch(/"content"\s*->\s*copyContentTree\s*\(/);
    expect(importPackage).toMatch(/"file"\s*,\s*null\s*,\s*""\s*->\s*throw\s+IllegalArgumentException/);
    expect(importPackage).toContain(
      "Android Live2D folders must be selected through the system folder picker",
    );
    expect(androidPackage).not.toContain("copyFileTree");

    expect(androidPackage).not.toContain("RandomAccessFile");
    expect(androidPackage).not.toContain("Os.rename");
    expect(androidNativeStoreCore).toContain("O_NOFOLLOW");
    expect(androidNativeStoreCore).toContain("openat");
    expect(androidNativeStoreCore).toContain("mkdirat");
    expect(androidNativeStoreCore).toContain("fstatat");
    expect(androidNativeStoreCore).toContain("flock");
  });

  it("bounds Android package retention and exposes safe discard through the bridge", () => {
    expect(androidPackage).toMatch(/maxDepth\s*:\s*Int\s*=\s*16\b/);
    expect(androidPackage).toMatch(/maxEntries\s*:\s*Int\s*=\s*1_024\b/);
    expect(androidPackage).toMatch(/maxFiles\s*:\s*Int\s*=\s*512\b/);
    expect(androidPackage).toMatch(/maxFileBytes\s*:\s*Long\s*=\s*64L\s*\*\s*1024L\s*\*\s*1024L/);
    expect(androidPackage).toMatch(/maxTotalBytes\s*:\s*Long\s*=\s*256L\s*\*\s*1024L\s*\*\s*1024L/);
    expect(androidPackage).toMatch(/maxManifestBytes\s*:\s*Long\s*=\s*2L\s*\*\s*1024L\s*\*\s*1024L/);
    expect(androidPackage).toMatch(/MAX_STORED_PACKAGE_COUNT\s*=\s*64\b/);
    expect(androidPackage).toMatch(
      /MAX_STORED_PACKAGE_BYTES\s*=\s*512L\s*\*\s*1024L\s*\*\s*1024L/,
    );

    const importPackage = sourceSection(
      androidPackage,
      /\bfun\s+import\s*\(/,
      /\n\s*fun\s+discard\s*\(/,
      "Android import",
    );
    expectInOrder(
      importPackage,
      [
        /Live2DPackageStorageLease\.acquire\s*\(/,
        /lease\.scavenge\s*\(/,
        /lease\.createTransaction\s*\(/,
        /Live2DModelPackagePolicy\.validate\s*\(/,
        /lease\.storedPackageStats\s*\(/,
        /transaction\.commit\s*\(/,
        /transaction\.verifyCommittedPublication\s*\(/,
      ],
      "Android validation, quota, and commit",
    );
    expect(importPackage).toMatch(
      /catch\s*\(\s*error\s*:\s*Throwable\s*\)[\s\S]*?transaction\.abort\s*\(\s*\)/,
    );
    expect(androidPackage).toMatch(/onMalformedInput\(CodingErrorAction\.REPORT\)/u);
    expect(androidPackage).toMatch(/onUnmappableCharacter\(CodingErrorAction\.REPORT\)/u);
    expect(androidNativeStore).toContain('System.loadLibrary("livecaster_package_store")');
    expect(androidNativeStoreBridge).not.toContain("GetStringUTFChars");
    expect(androidNativeStoreBridge).toContain("GetStringChars");
    expect(androidNativeStoreBridge).toContain("contains an unpaired surrogate");
    expect(androidNativeStoreBridge).toContain("string argument contains NUL");
    for (const method of [
      "nativeAcquire",
      "nativeScavenge",
      "nativeCreateTransaction",
      "nativeEnsureDirectory",
      "nativeOpenNewFile",
      "nativeSealFile",
      "nativeReadFile",
      "nativeCommit",
      "nativeAbort",
      "nativeVerifyCommittedPublication",
      "nativeStoredPackageStats",
      "nativeDiscard",
    ]) {
      expect(androidNativeStore).toMatch(new RegExp(`static\\s+native\\s+[^;]+\\s+${method}\\s*\\(`));
      expect(androidNativeStoreBridge).toContain(method);
    }
    expect(androidNativeStoreKotlin).toContain("nativeVerifyCommittedPublication");
    expect(androidNativeStoreKotlin).toMatch(
      /fun\s+verifyCommittedPublication\(\)\s*:\s*Boolean/u,
    );
    expect(androidNativeStoreCore).toContain("verifyCommittedPublication(Transaction& transaction)");
    expect(androidNativeStoreCore).toContain("committed publication marker changed during verification");
    expect(androidNativeStoreBridge).toMatch(
      /nativeRelease\([^)]*\)\s*noexcept/u,
    );
    expect(androidNativeStoreBridge).not.toContain("ownedTransactions");
    expect(androidNativeStoreBridge).not.toMatch(/vector\s*<\s*std::shared_ptr\s*<\s*Transaction/u);
    expect(androidNativeStoreBridge).toContain("leases.find(leaseHandle)");
    expect(androidNativeStoreKotlin).toContain("Live2DPackageNativeStore.nativeAcquire");
    expect(androidNativeStoreCMake).toContain("livecaster_package_store");
    expect(androidNativeStoreCMake).toContain("target_compile_features(live2d_package_store_posix PUBLIC cxx_std_17)");
    expect(androidNativeStoreCMake).toContain("target_compile_features(livecaster_package_store PRIVATE cxx_std_17)");
    expect(androidNativeStoreCMake).toContain("target_compile_options(livecaster_package_store PRIVATE -Wall -Wextra -Werror)");
    expect(androidJniCMake).toContain("project(appmodules");
    expect(androidJniCMake).toContain(
      "include(${REACT_ANDROID_DIR}/cmake-utils/ReactNative-application.cmake)",
    );
    expect(androidJniCMake).toMatch(/add_subdirectory\(\.\.\/cpp\s+[^)]+\)/u);
    expect(androidAppBuild).toMatch(
      /externalNativeBuild\s*\{[\s\S]*?path\s+file\(\s*"src\/main\/jni\/CMakeLists\.txt"\s*\)/,
    );
    expect(androidAppBuild).not.toMatch(/cppFlags\s+"/u);
    expect(androidProguardRules).toContain(
      "-keep class com.mobilelivecaster.streaming.Live2DPackageNativeStore",
    );

    const retainedQuota = sourceSection(
      androidPackage,
      /private\s+fun\s+enforceStorageQuota\s*\(/,
      /\n\s*private\s+data\s+class\s+ContentDocument/,
      "Android retained quota",
    );
    expect(retainedQuota).toContain("Live2DStoredPackageStats");
    expect(retainedQuota).toMatch(/stats\.packageCount\s+in\s+0\s+until\s+MAX_STORED_PACKAGE_COUNT/);
    expect(retainedQuota).toMatch(/stats\.totalBytes\s+in\s+0\.\.MAX_STORED_PACKAGE_BYTES/);

    const discardPackage = sourceSection(
      androidPackage,
      /\bfun\s+discard\s*\(/,
      /\n\s*private\s+fun\s+copyContentTree\s*\(/,
      "Android discard",
    );
    expect(discardPackage).toContain("Live2DImportedPackageReferencePolicy.parse");
    expect(discardPackage).toMatch(/lease\.discard\s*\(\s*reference\.packageName\s*,\s*reference\.manifestRelativePath\s*\)/);
    expect(discardPackage).not.toContain("canonicalFile");
    expect(androidImportedReferencePolicy).toContain("live2d-package-");
    expect(androidImportedReferencePolicy).toMatch(
      /endsWith\s*\(\s*"\.model3\.json"\s*,\s*ignoreCase\s*=\s*true\s*\)/,
    );
    expect(androidImportedReferencePolicy).toContain("requireSafeRelativePath");
    expect(androidImportedReferencePolicy).not.toContain("canonicalFile");

    expect(androidSceneStore).toMatch(/Executors\.newSingleThreadExecutor\s*\{/);
    expect(androidSceneStore).toContain("Intent.ACTION_OPEN_DOCUMENT_TREE");
    expect(androidSceneStore).toContain("Intent.FLAG_GRANT_PREFIX_URI_PERMISSION");
    expect(androidSceneStore).toMatch(
      /@ReactMethod\s+fun\s+discardLive2DModelAsset\s*\([\s\S]*?\.discard\s*\(\s*modelJsonUri\s*\)/,
    );
    expect(androidSceneStore).toMatch(
      /registerAssetPromise\s*\(\s*promise\s*,\s*requireExclusiveImport\s*=\s*true\s*\)/,
    );
    expect(androidSceneStore).toMatch(
      /if\s*\(\s*!settled\s*\)[\s\S]*?cleanupUnclaimedLive2DPackage\(\s*importedUri\s*\)/,
    );
    expect(androidSceneStore).toMatch(
      /var\s+preparedUri\s*:\s*String\?\s*=\s*null[\s\S]*?catch\s*\(\s*error\s*:\s*Throwable\s*\)[\s\S]*?preparedUri\?\.let[\s\S]*?cleanupUnclaimedLive2DPackage\(\s*unclaimedUri\s*\)/,
    );
    const settlementHelper = sourceSection(
      androidSceneStore,
      /private\s+fun\s+settleAssetPromise\s*\(/,
      /\n\s*private\s+fun\s+cleanupUnclaimedLive2DPackage\s*\(/,
      "asset promise settlement",
    );
    expectInOrder(
      settlementHelper,
      [
        /pendingAssetPromises\.contains\(\s*promise\s*\)/,
        /action\(\)/,
        /pendingAssetPromises\.remove\(\s*promise\s*\)/,
      ],
      "exception-safe asset promise settlement",
    );
    const cleanupHelper = sourceSection(
      androidSceneStore,
      /private\s+fun\s+cleanupUnclaimedLive2DPackage\s*\(/,
      /\n\s*private\s+fun\s+retryPendingLive2DPackageCleanup\s*\(/,
      "Live2D unclaimed-package cleanup",
    );
    expectInOrder(
      cleanupHelper,
      [
        /pendingLive2DCleanupStore\.add\(\s*modelJsonUri\s*\)/,
        /Live2DModelPackageImporter\([^\n]+\)\.discard\(\s*modelJsonUri\s*\)/,
        /pendingLive2DCleanupStore\.remove\(\s*modelJsonUri\s*\)/,
      ],
      "Live2D cleanup persistence",
    );
    expect(cleanupHelper).toContain("if (cleanupQueued)");
    expect(cleanupHelper).toContain("could not be journaled or removed");
    expect(androidSceneStore).toMatch(
      /init\s*\{[\s\S]*?assetIoExecutor\.execute\s*\{\s*retryPendingLive2DPackageCleanup\(\)\s*\}/,
    );
    expect(androidPendingCleanupStore).toContain("class Live2DPendingCleanupStore");
    expectInOrder(
      androidPendingCleanupStore,
      [
        /fun\s+add\s*\(/,
        /putStringSet\(/,
        /\.commit\(\)/,
        /fun\s+remove\s*\(/,
        /\.commit\(\)/,
      ],
      "Live2D pending cleanup persistence",
    );
    expect(androidSceneStore).toMatch(
      /override\s+fun\s+invalidate\s*\(\s*\)[\s\S]*?pendingAssetPromises\.clear\s*\(\s*\)[\s\S]*?assetIoExecutor\.shutdownNow\s*\(\s*\)/,
    );
    expect(androidSceneStore).toMatch(
      /registerPendingPicker[\s\S]*?synchronized\s*\(\s*assetPromiseLock\s*\)/,
    );
    expect(androidSceneStore).not.toMatch(/\bfun\s+takePendingPicker\s*\(/);
    expect(androidSceneStore).toMatch(
      /override\s+fun\s+invalidate[\s\S]*?synchronized\s*\(\s*assetPromiseLock\s*\)[\s\S]*?pendingPicker\s*=\s*null/,
    );
  });

  it("atomically hands Android picker results to tracked worker operations", () => {
    const activityResult = sourceSection(
      androidSceneStore,
      /override\s+fun\s+onActivityResult\s*\(/,
      /\n\s*init\s*\{/,
      "Android picker activity result",
    );
    expect(activityResult).toMatch(
      /val\s+selection\s*=\s*consumePendingPickerResult\s*\(\s*requestCode\s*,\s*resultCode\s*,\s*data\s*\)\s*\?:\s*return/,
    );
    expect(activityResult).toMatch(
      /enqueueLive2DModelPackageImport\s*\([\s\S]*?promiseAlreadyRegistered\s*=\s*true\s*\)/,
    );
    expect(activityResult).toMatch(
      /enqueueSceneAssetCopy\s*\([\s\S]*?promiseAlreadyRegistered\s*=\s*true\s*\)/,
    );
    expect(occurrenceCount(activityResult, /promiseAlreadyRegistered\s*=\s*true/)).toBe(2);

    const consumeResult = sourceSection(
      androidSceneStore,
      /private\s+fun\s+consumePendingPickerResult\s*\(/,
      /\n\s*private\s+fun\s+rejectPendingPickerStartFailure\s*\(/,
      "Android atomic picker result transition",
    );
    expect(consumeResult).toMatch(
      /private\s+fun\s+consumePendingPickerResult\s*\(\s*requestCode\s*:\s*Int\s*,\s*resultCode\s*:\s*Int\s*,\s*data\s*:\s*Intent\?\s*\)\s*:\s*PendingSceneAssetSelection\?\s*=\s*synchronized\s*\(\s*assetPromiseLock\s*\)\s*\{/,
    );
    expectInOrder(
      consumeResult,
      [
        /val\s+pending\s*=\s*pendingPicker\s*\?:\s*return@synchronized\s+null/,
        /if\s*\(\s*pending\.requestCode\s*!=\s*requestCode\s*\)\s*\{\s*return@synchronized\s+null\s*\}/,
        /pendingPicker\s*=\s*null/,
        /val\s+uri\s*=\s*if\s*\(\s*resultCode\s*==\s*Activity\.RESULT_OK\s*\)\s*data\?\.data\s*else\s*null/,
      ],
      "Android request-correlated picker consumption",
    );
    expect(androidSceneStore).toMatch(
      /private\s+data\s+class\s+PendingSceneAssetPicker\s*\([\s\S]*?val\s+assetKind\s*:\s*SceneAssetKind\s*,[\s\S]*?val\s+requestCode\s*:\s*Int\s*\)/,
    );
    for (const [method, assetKind, requestCode] of [
      ["pickStillImageAsset", "STILL_IMAGE", "STILL_IMAGE_PICK_REQUEST_CODE"],
      ["pickVrmModelAsset", "VRM_MODEL", "VRM_MODEL_PICK_REQUEST_CODE"],
      ["pickLive2DModelAsset", "LIVE2D_MODEL", "LIVE2D_MODEL_PICK_REQUEST_CODE"],
    ]) {
      const picker = sourceSection(
        androidSceneStore,
        new RegExp(`fun\\s+${method}\\s*\\(`),
        /\n\s*@ReactMethod|\n\s*private\s+fun/,
        `Android ${method}`,
      );
      expectInOrder(
        picker,
        [
          new RegExp(
            `registerPendingPicker\\s*\\([\\s\\S]*?SceneAssetKind\\.${assetKind}\\s*,[\\s\\S]*?${requestCode}\\s*\\)`,
          ),
          new RegExp(`startActivityForResult\\s*\\(\\s*intent\\s*,\\s*${requestCode}\\s*\\)`),
        ],
        `Android ${method} request code`,
      );
    }
    expect(consumeResult).toMatch(
      /if\s*\(\s*uri\s*==\s*null\s*\)\s*\{\s*pending\.promise\.resolve\s*\(\s*null\s*\)\s*return@synchronized\s+null\s*\}/,
    );
    expect(consumeResult).toMatch(
      /if\s*\(\s*pending\.assetKind\s*==\s*SceneAssetKind\.LIVE2D_MODEL\s*&&\s*live2DImportInFlight\s*\)\s*\{[\s\S]*?pending\.promise\.reject\s*\(\s*"scene_asset_import_busy"[\s\S]*?return@synchronized\s+null\s*\}/,
    );
    expectInOrder(
      consumeResult,
      [
        /if\s*\(\s*pending\.assetKind\s*==\s*SceneAssetKind\.LIVE2D_MODEL\s*\)\s*\{\s*live2DImportInFlight\s*=\s*true\s*\}/,
        /pendingAssetPromises\s*\+=\s*pending\.promise/,
        /PendingSceneAssetSelection\s*\(/,
      ],
      "Android successful picker registration",
    );
    expect(androidSceneStore).toMatch(
      /private\s+data\s+class\s+PendingSceneAssetSelection\s*\([\s\S]*?val\s+promise\s*:\s*Promise[\s\S]*?val\s+uri\s*:\s*Uri\s*\)/,
    );

    const rejectLaunchFailure = sourceSection(
      androidSceneStore,
      /private\s+fun\s+rejectPendingPickerStartFailure\s*\(/,
      /\n}\n\ninternal\s+fun/,
      "Android picker launch failure transition",
    );
    expect(rejectLaunchFailure).toMatch(
      /private\s+fun\s+rejectPendingPickerStartFailure\s*\([\s\S]*?\)\s*\{\s*synchronized\s*\(\s*assetPromiseLock\s*\)\s*\{\s*if\s*\(\s*pendingPicker\?\.promise\s*===\s*promise\s*\)\s*\{\s*pendingPicker\s*=\s*null\s*promise\.reject\s*\(\s*"scene_asset_picker_failed"\s*,\s*error\s*\)\s*\}\s*\}/,
    );
    const pickerLaunchCount = occurrenceCount(
      androidSceneStore,
      /activity\.startActivityForResult\s*\(/,
    );
    const synchronizedLaunchFailureCount = occurrenceCount(
      androidSceneStore,
      /catch\s*\(\s*error\s*:\s*Throwable\s*\)\s*\{\s*rejectPendingPickerStartFailure\s*\(\s*promise\s*,\s*error\s*\)\s*\}/,
    );
    expect(pickerLaunchCount).toBeGreaterThan(0);
    expect(synchronizedLaunchFailureCount).toBe(pickerLaunchCount);
    expect(androidSceneStore).not.toContain("removePendingPicker");
  });

  it("bounds ordinary Android scene assets off the picker thread and lifecycle-tracks analysis", () => {
    expect(androidSceneStore).not.toContain("takePersistableUriPermission");
    expect(androidSceneStore).not.toContain("FLAG_GRANT_PERSISTABLE_URI_PERMISSION");
    expect(androidSceneStore).toMatch(
      /onActivityResult[\s\S]*?enqueueSceneAssetCopy\s*\(\s*uri\s*,\s*uri\.toString\(\)/,
    );

    const sceneAssetCopy = sourceSection(
      androidSceneStore,
      /private\s+fun\s+copySceneAsset\s*\(/,
      /\n\s*private\s+fun\s+importLive2DModelPackage\s*\(/,
      "Android scene asset copy",
    );
    expect(sceneAssetCopy).not.toContain("copyTo(");
    expectInOrder(
      sceneAssetCopy,
      [
        /SCENE_ASSET_STAGING_PREFIX/,
        /ByteArray\s*\(\s*64\s*\*\s*1024\s*\)/,
        /assetKind\.maximumBytes\s*-\s*count/,
        /output\.fd\.sync\s*\(\s*\)/,
        /Os\.rename\s*\(/,
      ],
      "Android bounded atomic scene asset copy",
    );
    expect(sceneAssetCopy).toMatch(/finally\s*\{[\s\S]*?staging\.delete\s*\(\s*\)/);
    expect(androidSceneStore).toMatch(/STILL_IMAGE\([^\n]*64L\s*\*\s*1024L\s*\*\s*1024L/);
    expect(androidSceneStore).toMatch(/VRM_MODEL\([^\n]*80L\s*\*\s*1024L\s*\*\s*1024L/);
    expect(androidSceneStore).toMatch(
      /baseName\.startsWith\(\s*"live2d-package-"[\s\S]*?"asset-\$baseName"/,
    );

    const analysis = sourceSection(
      androidSceneStore,
      /fun\s+analyzeStillImageAsset\s*\(/,
      /\n\s*private\s+fun\s+createStillImageFaceDetectorOrNull\s*\(/,
      "Android still-image analysis",
    );
    expect(analysis).toMatch(/registerAssetPromise\s*\(\s*promise\s*,\s*requireExclusiveImport\s*=\s*false\s*\)/);
    expect(analysis).toMatch(/assetIoExecutor\.execute\s*\{/);
    expect(analysis).toMatch(/settleAssetPromise\s*\(\s*promise\s*\)/);
    expect(analysis).toMatch(/onCleanup\s*=\s*\{[\s\S]*?detector\.close\s*\(\s*\)[\s\S]*?recycleBitmap/);
  });

  it("keeps the iOS folder bridge scoped, serialized, invalidatable, and discardable", () => {
    expect(iosPackage).toMatch(/maximumDepth\s*=\s*16\b/);
    expect(iosPackage).toMatch(/maximumEntryCount\s*=\s*1_024\b/);
    expect(iosPackage).toMatch(/maximumFileCount\s*=\s*512\b/);
    expect(iosPackage).toMatch(/maximumFileSize\s*=\s*64\s*\*\s*1024\s*\*\s*1024/);
    expect(iosPackage).toMatch(/maximumTotalSize\s*=\s*256\s*\*\s*1024\s*\*\s*1024/);
    expect(iosPackage).toMatch(/maximumManifestSize\s*=\s*2\s*\*\s*1024\s*\*\s*1024/);
    expect(iosPackage).toMatch(/maximumStoredPackageCount\s*=\s*64\b/);
    expect(iosPackage).toMatch(/maximumStoredPackageSize\s*=\s*512\s*\*\s*1024\s*\*\s*1024/);

    const iosImport = sourceSection(
      iosPackage,
      /static\s+func\s+importPackage\s*\(/,
      /\n\s*static\s+func\s+discardImportedPackage\s*\(/,
      "iOS import",
    );
    expectInOrder(
      iosImport,
      [
        /withPackageStorageLock\s*\(\s*in:\s*destinationDirectory\s*\)/,
        /requireStorageLeaseActive\s*\(\s*storageLease\s*\)/,
        /scavengeIncompleteTransactions\s*\(/,
        /inventory\s*=\s*try\s+inventoryPackage\s*\([\s\S]*?rootDescriptor:\s*sourceDescriptor/,
        /sourceValidation\s*=\s*try\s+validatePackage\s*\(/,
        /expectedIdentity:\s*file\.identity/,
        /stagedInventory\s*=\s*try\s+inventoryPackage\s*\(/,
        /packageLayoutsMatch\s*\(\s*inventory\s*,\s*stagedInventory\s*\)/,
        /stagedValidation\s*=\s*try\s+validatePackage\s*\(/,
        /stagedValidation\s*==\s*sourceValidation/,
        /enforceStorageQuota\s*\(/,
        /writePackageMarker\s*\([\s\S]*?packageFormatMarkerFileName/,
        /synchronizeStagingDirectories\s*\(/,
        /requireOwnedDirectoryEntry\s*\([\s\S]*?named:\s*stagingName/,
        /beforePromotion/,
        /renameDirectoryExclusive\s*\(/,
        /requireOwnedDirectoryEntry\s*\([\s\S]*?named:\s*finalName/,
        /synchronizeDirectoryDescriptor\s*\(\s*storageLease\.destinationDescriptor\s*\)/,
        /writePackageMarker\s*\([\s\S]*?packageCommitMarkerFileName/,
        /synchronizeDirectoryDescriptor\s*\(\s*staging\.descriptor\s*\)/,
        /requireStorageLeaseActive\s*\(\s*storageLease\s*\)/,
      ],
      "iOS validation, stability, quota, and commit",
    );
    expect(iosImport).not.toContain("FileManager.default.moveItem");
    expect(iosImport).not.toContain("try? FileManager.default.removeItem");
    expect(iosImport).toMatch(
      /catch\s*\{[\s\S]*?removeOwnedDirectory\s*\([\s\S]*?throw\s+PackageError\.cleanupFailed/,
    );
    expect(iosPackage).toMatch(
      /private\s+struct\s+PackageFile[\s\S]*?let\s+identity:\s*FileIdentity/,
    );
    expect(iosPackage).toMatch(
      /private\s+static\s+func\s+inventoryPackage\s*\([\s\S]*?rootDescriptor:\s*Int32[\s\S]*?openRegularFileForReading\s*\([\s\S]*?identity:\s*identity/,
    );
    expect(iosPackage).toMatch(
      /private\s+static\s+func\s+readFile\s*\([\s\S]*?expectedIdentity:\s*FileIdentity[\s\S]*?identity\s*==\s*expectedIdentity/,
    );
    expect(iosPackage).toMatch(
      /private\s+static\s+func\s+copyFile\s*\([\s\S]*?expectedIdentity:\s*FileIdentity[\s\S]*?identity\s*==\s*expectedIdentity/,
    );

    const iosStorageLock = sourceSection(
      iosPackage,
      /private\s+static\s+func\s+withPackageStorageLock\s*</,
      /\n\s*private\s+static\s+func\s+createStagingDirectory\s*\(/,
      "iOS Live2D process storage lock",
    );
    expectInOrder(
      iosStorageLock,
      [
        /storageLock\.lock\s*\(\s*\)/,
        /parentURL\s*=\s*destinationURL\.deletingLastPathComponent/,
        /O_RDONLY\s*\|\s*O_DIRECTORY\s*\|\s*O_NOFOLLOW/,
        /fstat\s*\(\s*parentDescriptor/,
        /liveCasterFlock\s*\(\s*parentDescriptor\s*,\s*Int32\s*\(\s*LOCK_EX\s*\)/,
        /lstat\s*\(\s*parentURL\.path/,
        /mkdirat\s*\(\s*parentDescriptor/,
        /openat\s*\([\s\S]*?parentDescriptor[\s\S]*?O_RDONLY\s*\|\s*O_DIRECTORY\s*\|\s*O_NOFOLLOW/,
        /entryIdentity\s*\([\s\S]*?destinationName[\s\S]*?parentDescriptor/,
        /PackageStorageLease\s*\(/,
        /requireStorageLeaseActive\s*\(\s*storageLease\s*\)/,
      ],
      "iOS process and descriptor storage lock",
    );
    expect(iosStorageLock).toMatch(
      /liveCasterFlock\s*\(\s*parentDescriptor\s*,\s*Int32\s*\(\s*LOCK_UN\s*\)/,
    );
    expect(iosStorageLock).not.toContain("storageLockFileName");
    expect(iosStorageLock).not.toContain("Darwin.lockf");
    expect(iosStorageLock).toMatch(
      /storageLeaseIsActive[\s\S]*?fstat\s*\(\s*storageLease\.parentDescriptor[\s\S]*?lstat\s*\(\s*storageLease\.parentURL\.path[\s\S]*?entryIdentity\s*\([\s\S]*?storageLease\.destinationName/,
    );
    expect(iosPackage).toMatch(
      /private\s+static\s+func\s+entryIdentity[\s\S]*?fstatat\s*\([\s\S]*?AT_SYMLINK_NOFOLLOW/,
    );
    expect(iosPackage).toMatch(
      /private\s+static\s+func\s+renameEntryExclusive[\s\S]*?renameatx_np\s*\([\s\S]*?RENAME_EXCL/,
    );
    expect(iosPackage).toMatch(
      /private\s+static\s+func\s+synchronizeStagingDirectories[\s\S]*?withOpenRelativeDirectory[\s\S]*?synchronizeDirectoryDescriptor\s*\(\s*rootDescriptor\s*\)/,
    );
    expect(iosPackage).toMatch(
      /private\s+static\s+func\s+createOutputFile[\s\S]*?openat\s*\([\s\S]*?O_EXCL\s*\|\s*O_NOFOLLOW/,
    );
    expect(iosPackage).toMatch(
      /private\s+static\s+func\s+removeOwnedDirectory[\s\S]*?ensureCleanupOwnershipMarker[\s\S]*?beforeQuarantine[\s\S]*?cleanupDirectoryPrefix[\s\S]*?renameEntryExclusive[\s\S]*?removeDirectoryContents[\s\S]*?preservingEntryNamed:\s*cleanupOwnershipMarkerFileName[\s\S]*?unlinkat/,
    );
    expect(iosPackage).not.toMatch(
      /private\s+static\s+func\s+removeOwnedDirectory[\s\S]*?FileManager\.default\.removeItem/,
    );
    expect(iosPackage).toMatch(
      /private\s+static\s+func\s+scavengeIncompleteTransactions[\s\S]*?cleanupOwnershipMarkerMatches[\s\S]*?removeOwnedDirectory[\s\S]*?packageFormatMarkerFileName[\s\S]*?packageCommitMarkerFileName/,
    );
    expect(iosPackage).toMatch(
      /private\s+static\s+func\s+removeEmptyUnmarkedTransactionDirectory[\s\S]*?directoryEntryNames[\s\S]*?isEmpty[\s\S]*?unlinkat[\s\S]*?AT_REMOVEDIR/,
    );

    const iosRetainedQuota = sourceSection(
      iosPackage,
      /private\s+static\s+func\s+enforceStorageQuota\s*\(/,
      /\n\s*private\s+static\s+func\s+collectExpressions\s*\(/,
      "iOS retained quota",
    );
    expect(iosRetainedQuota).toMatch(
      /storedPackages\.count\s*<\s*maximumStoredPackageCount/,
    );
    expect(iosRetainedQuota).toMatch(
      /inventoryPackage\s*\([\s\S]*?at:\s*packageURL[\s\S]*?allowInternalMarkers:\s*true/,
    );
    expect(iosRetainedQuota).toMatch(
      /maximumStoredPackageSize\s*-\s*incomingSize\s*-\s*packageSize/,
    );

    const iosDiscard = sourceSection(
      iosPackage,
      /static\s+func\s+discardImportedPackage\s*\(/,
      /\n\s*private\s+struct\s+PackageFile/,
      "iOS discard",
    );
    expect(iosDiscard).toContain("isSameOrDescendant");
    expect(iosDiscard).toContain("packageDirectoryPrefix");
    expect(iosDiscard).toMatch(/hasSuffix\s*\(\s*"\.model3\.json"\s*\)/);
    expect(iosDiscard).toMatch(/isSymbolicLink\s*!=\s*true/);
    expect(iosDiscard).toMatch(/entryIdentity\s*\([\s\S]*?packageIdentity/);
    expect(iosDiscard).toMatch(/removeOwnedDirectory\s*\([\s\S]*?expectedIdentity:\s*packageIdentity/);
    expect(iosDiscard).toMatch(/requireStorageLeaseActive\s*\(\s*storageLease\s*\)/);

    expect(iosSceneStore).toMatch(
      /final\s+class\s+LiveCasterSceneStore[^{]*\bRCTInvalidating\b/,
    );
    expect(iosSceneStore).toMatch(
      /sceneAssetIOQueue\s*=\s*DispatchQueue\s*\([\s\S]*?label\s*:\s*"com\.mobilelivecaster\.scene-assets\.io"/,
    );
    expect(iosSceneStore).not.toMatch(
      /sceneAssetIOQueue\s*=\s*DispatchQueue\s*\([\s\S]{0,300}?attributes\s*:\s*\.concurrent/,
    );
    expect(iosSceneStore).toMatch(
      /presentSceneAssetPicker\s*\([\s\S]*?assetKind:\s*\.live2DModelPackage[\s\S]*?contentTypes:\s*\[\s*\.folder\s*\]/,
    );

    const scopedCopy = sourceSection(
      iosSceneStore,
      /private\s+func\s+copyLive2DModelPackage\s*\(/,
      /\n\s*private\s+func\s+enqueueLive2DModelPackageImport\s*\(/,
      "iOS security-scoped copy",
    );
    expectInOrder(
      scopedCopy,
      [
        /startAccessingSecurityScopedResource\s*\(/,
        /defer\s*\{/,
        /stopAccessingSecurityScopedResource\s*\(/,
        /LiveCasterLive2DModelPackage\.importPackage\s*\(/,
      ],
      "iOS security scope lifetime",
    );
    expect(scopedCopy).toMatch(
      /guard\s+accessGranted\s*\|\|\s*isAppOwnedSourceURL\s*\(\s*sourceURL\s*\)/,
    );

    const enqueueImport = sourceSection(
      iosSceneStore,
      /private\s+func\s+enqueueLive2DModelPackageImport\s*\(/,
      /\n\s*private\s+func\s+registerAssetOperation\s*\(/,
      "iOS import queue",
    );
    expect(enqueueImport).toMatch(
      /registerAssetOperation\s*\(\s*reject:\s*reject\s*,\s*exclusiveLive2DImport:\s*true\s*\)/,
    );
    expect(enqueueImport).toMatch(/sceneAssetIOQueue\.async\s*\{/);
    expect(enqueueImport).toMatch(/operationID:\s*operationID/);
    expect(enqueueImport).toMatch(
      /if\s+!settled[\s\S]*?discardImportedPackage\s*\([\s\S]*?modelJsonURL:\s*manifestURL/,
    );
    expect(iosPackage).toMatch(/shouldContinue:\s*\(\)\s*->\s*Bool\s*=\s*\{\s*true\s*\}/);
    expect(iosPackage).toMatch(/requireImportActive\s*\(\s*shouldContinue\s*\)/);
    expect(iosSceneStore).toMatch(/isAssetOperationActive\s*\(\s*operationID\s*\)/);

    const invalidation = sourceSection(
      iosSceneStore,
      /\bfunc\s+invalidate\s*\(\s*\)/,
      /\n\s*@objc\(saveScene/,
      "iOS invalidation",
    );
    expect(invalidation).toMatch(/performPromiseSettlementSynchronously\s*\{/);
    expect(invalidation).toMatch(/moduleInvalidated\s*=\s*true/);
    expect(invalidation).toMatch(/pendingAssetOperations\.removeAll\s*\(\s*\)/);
    expect(invalidation).toMatch(/pendingRejects\.forEach[\s\S]*?scene_store_invalidated/);
    expect(invalidation).toMatch(/clearStillImagePickerLocked\s*\(\s*\)/);
    expect(invalidation).toMatch(/pendingPicker\?\.controller\?\.dismiss\s*\(/);
    expect(invalidation).toMatch(/pendingPicker\?\.reject\s*\(\s*"scene_store_invalidated"/);

    expect(iosSceneStore).toMatch(
      /@objc\(discardLive2DModelAsset:resolver:rejecter:\)[\s\S]*?sceneAssetIOQueue\.async[\s\S]*?discardImportedPackage\s*\(/,
    );
    expect(iosBridge).toMatch(
      /RCT_EXTERN_METHOD\(discardLive2DModelAsset:\(NSString \*\)modelJsonURI[\s\S]*?resolver:/,
    );
  });

  it("bounds ordinary iOS scene assets off the picker thread and correlates picker lifecycle", () => {
    for (const [prepareMethod, assetKind] of [
      ["prepareStillImageAsset", "stillImage"],
      ["prepareVrmModelAsset", "vrmModel"],
    ]) {
      const prepare = sourceSection(
        iosSceneStore,
        new RegExp(`func\\s+${prepareMethod}\\s*\\(`),
        /\n\s*@objc\(/,
        `iOS ${prepareMethod}`,
      );
      expect(prepare).toMatch(
        new RegExp(`enqueueSceneAssetCopy\\s*\\([\\s\\S]*?assetKind:\\s*\\.${assetKind}`),
      );
      expect(prepare).not.toContain("copySceneAsset(");
    }

    const copy = sourceSection(
      iosSceneStore,
      /private\s+func\s+copySceneAsset\s*\(/,
      /\n\s*private\s+func\s+enqueueSceneAssetCopy\s*\(/,
      "iOS bounded scene asset copy",
    );
    expectInOrder(
      copy,
      [
        /startAccessingSecurityScopedResource\s*\(\s*\)/,
        /guard\s+accessGranted\s*\|\|\s*isAppOwnedSourceURL\s*\(\s*sourceURL\s*\)/,
        /NSFileCoordinator\s*\(\s*filePresenter:\s*nil\s*\)/,
        /options:\s*\[\s*\.withoutChanges\s*\]/,
        /LiveCasterSceneAssetFile\.copy\s*\(/,
        /maximumBytes:\s*assetKind\.maximumBytes/,
        /isAssetOperationActive\s*\(\s*operationID\s*\)/,
      ],
      "iOS coordinated bounded copy",
    );
    const enqueue = sourceSection(
      iosSceneStore,
      /private\s+func\s+enqueueSceneAssetCopy\s*\(/,
      /\n\s*private\s+func\s+discardCopiedSceneAsset\s*\(/,
      "iOS scene asset queue",
    );
    expectInOrder(
      enqueue,
      [
        /registerAssetOperation\s*\(\s*reject:\s*reject\s*,\s*exclusiveLive2DImport:\s*false\s*\)/,
        /sceneAssetIOQueue\.async\s*\{/,
        /copySceneAsset\s*\(/,
        /completeAssetOperation\s*\(\s*operationID\s*\)/,
        /if\s+!settled\s*\{\s*discardCopiedSceneAsset\s*\(\s*destinationURL\s*\)/,
      ],
      "iOS tracked scene asset queue",
    );
    expect(iosSceneStore).toMatch(/case\s+\.stillImage:\s*return\s+64\s*\*\s*1024\s*\*\s*1024/);
    expect(iosSceneStore).toMatch(/case\s+\.vrmModel:\s*return\s+80\s*\*\s*1024\s*\*\s*1024/);

    const pickerRegistration = sourceSection(
      iosSceneStore,
      /private\s+func\s+registerSceneAssetPicker\s*\(/,
      /\n\s*private\s+func\s+takeStillImagePicker\s*\(/,
      "iOS picker registration",
    );
    expectInOrder(
      pickerRegistration,
      [
        /sceneAssetStateLock\.lock\s*\(\s*\)/,
        /guard\s+!moduleInvalidated/,
        /guard\s+stillImagePickerResolve\s*==\s*nil[\s\S]*?activeDocumentPicker\s*==\s*nil/,
        /activeDocumentPicker\s*=\s*controller/,
      ],
      "iOS picker registration lock",
    );
    const pickerTake = sourceSection(
      iosSceneStore,
      /private\s+func\s+takeStillImagePicker\s*\(/,
      /\n\s*private\s+func\s+clearStillImagePickerLocked\s*\(/,
      "iOS picker result correlation",
    );
    expectInOrder(
      pickerTake,
      [
        /sceneAssetStateLock\.lock\s*\(\s*\)/,
        /guard\s+activeDocumentPicker\s*===\s*controller/,
        /clearStillImagePickerLocked\s*\(\s*\)/,
      ],
      "iOS picker controller identity",
    );
    expect(iosSceneStore).toMatch(
      /documentPickerWasCancelled[\s\S]*?performPromiseSettlementSynchronously\s*\{[\s\S]*?takeStillImagePicker\s*\(\s*matching:\s*controller\s*\)/,
    );
    expect(iosSceneStore).toMatch(
      /didPickDocumentsAt[\s\S]*?performPromiseSettlementSynchronously\s*\{[\s\S]*?takeStillImagePicker\s*\(\s*matching:\s*controller\s*\)/,
    );

    const operationCompletion = sourceSection(
      iosSceneStore,
      /private\s+func\s+completeAssetOperation\s*\(/,
      /\n\s*private\s+func\s+analyzeStillImage\s*\(/,
      "iOS scene asset operation completion",
    );
    expectInOrder(
      operationCompletion,
      [
        /performPromiseSettlementSynchronously\s*\{/,
        /sceneAssetStateLock\.lock\s*\(\s*\)/,
        /pendingAssetOperations\.removeValue/,
        /sceneAssetStateLock\.unlock\s*\(\s*\)/,
        /completion\s*\(\s*\)/,
      ],
      "iOS Promise completion outside state lock",
    );

    const analysis = sourceSection(
      iosSceneStore,
      /func\s+analyzeStillImageAsset\s*\(/,
      /\n\s*@objc\(saveSessionSummaries/,
      "iOS still-image analysis",
    );
    expect(analysis).toMatch(/registerAssetOperation\s*\(/);
    expect(analysis).toMatch(/sceneAssetIOQueue\.async\s*\{/);
    expect(analysis).toMatch(/isAssetOperationActive\s*\(\s*operationID\s*\)/);
    expect(analysis).toMatch(/completeAssetOperation\s*\(\s*operationID\s*\)/);

    expect(iosProject.match(/LiveCasterSceneAssetFile\.swift in Sources/g)).toHaveLength(2);
    expect(iosProject.match(/F62000000000000000000001/g)).toHaveLength(2);
    const broadcastSources = iosProject.match(
      /B10000000000000000000009 \/\* Sources \*\/ = \{[\s\S]*?\n\t\t\};/,
    )?.[0];
    expect(broadcastSources).toBeDefined();
    expect(broadcastSources).not.toContain("LiveCasterSceneAssetFile.swift");
    expect(iosSceneAssetFile).toContain("O_NOFOLLOW");
    expect(iosSceneAssetFile).toContain("renameat");
    expect(iosSceneAssetFile).toMatch(
      /renameatx_np\s*\([\s\S]*?stagingCommitted\s*=\s*true[\s\S]*?fsync\s*\(\s*directoryDescriptor\s*\)/,
    );
  });

  it("keeps iOS no-follow, coordination, and descriptor stability together", () => {
    const iosImportSources = `${iosPackage}\n${iosSceneAssetFile}\n${iosSceneStore}`;

    expect(iosImportSources).toMatch(/\bopen\s*\([\s\S]{0,500}?\bO_NOFOLLOW\b/);
    expect(iosPackage).toMatch(/\bopenat\s*\([\s\S]{0,500}?\bO_NOFOLLOW\b/);
    expect(iosPackage).toMatch(/fromRootDescriptor:\s*sourceDescriptor/);
    expect(iosImportSources).toMatch(
      /NSFileCoordinator[\s\S]*?\.coordinate\s*\(\s*readingItemAt:/,
    );
    expect(iosImportSources).toMatch(/options:\s*\[\s*\.withoutChanges\s*\]/);
    expect(occurrenceCount(iosImportSources, /\bfstat\s*\(/)).toBeGreaterThanOrEqual(2);
    expect(iosPackage).toMatch(/private\s+struct\s+FileIdentity\s*:\s*Equatable/);
    for (const field of ["st_dev", "st_ino", "st_size", "st_mode"]) {
      expect(iosPackage).toMatch(new RegExp(`\\b${field}\\b`));
    }
    expect(iosPackage).toMatch(/\bst_(?:mtime|mtimespec)\b/);
    expect(iosPackage).toMatch(/\bst_(?:ctime|ctimespec)\b/);
    expect(iosPackage).toMatch(
      /fstat\s*\(\s*input\.fileDescriptor[\s\S]*?FileIdentity\s*\(\s*metadata\s*\)\s*==\s*identity/,
    );
    expect(occurrenceCount(iosPackage, /requireUnchanged\s*\(/)).toBeGreaterThanOrEqual(3);
    expect(iosPackage).toContain("sourceChanged");
  });

  it("keeps TypeScript Live2D fallback fail-closed and cleans stale packages", () => {
    const prepare = sourceSection(
      typescriptSceneStore,
      /export\s+const\s+prepareLive2DModelAsset\s*=/,
      /\n\s*export\s+const\s+pickLive2DModelAsset\s*=/,
      "TypeScript Live2D preparation",
    );
    expect(prepare).toMatch(
      /if\s*\(\s*!canUseMobileSceneStore\s*\(\s*\)\s*\|\|\s*!nativeStore\?\.prepareLive2DModelAsset\s*\)\s*\{\s*throw\s+new\s+Error/,
    );
    expect(prepare).not.toMatch(/return\s+trimmedUri\s*;/);
    expect(prepare).toMatch(
      /return\s+nativeStore\.prepareLive2DModelAsset\s*\(\s*trimmedUri\s*,\s*filenameHint\s*\)/,
    );

    const pick = sourceSection(
      typescriptSceneStore,
      /export\s+const\s+pickLive2DModelAsset\s*=/,
      /\n\s*export\s+const\s+discardLive2DModelAsset\s*=/,
      "TypeScript Live2D picker",
    );
    expect(pick).toMatch(/!nativeStore\?\.pickLive2DModelAsset[\s\S]*?throw\s+new\s+Error/);
    expect(pick).toMatch(/return\s+nativeStore\.pickLive2DModelAsset\s*\(\s*filenameHint\s*\)/);

    const discard = sourceSection(
      typescriptSceneStore,
      /export\s+const\s+discardLive2DModelAsset\s*=/,
      /\n\s*export\s+const\s+prepareVrmModelAsset\s*=/,
      "TypeScript Live2D discard",
    );
    expect(discard).toMatch(
      /!trimmedUri\s*\|\|\s*!canUseMobileSceneStore\s*\(\s*\)\s*\|\|\s*!nativeStore\?\.discardLive2DModelAsset/,
    );
    expect(discard).toMatch(/return\s+false\s*;/);
    expect(discard).toMatch(
      /return\s+nativeStore\.discardLive2DModelAsset\s*\(\s*trimmedUri\s*\)/,
    );

    const completion = sourceSection(
      mobileStudio,
      /const\s+completePreparedLive2DAsset\s*=/,
      /\n\s*const\s+prepareSelectedLive2DModelAsset\s*=/,
      "mobile Live2D completion",
    );
    expect(completion).toMatch(
      /discardPreparedPackage\s*=\s*\(\s*uri:[^)]+\)[\s\S]*?discardLive2DModelAsset\s*\(\s*uri\s*\)/,
    );
    expect(completion).toMatch(
      /if\s*\(\s*!isAssetOperationCurrent\s*\(\s*generation\s*\)\s*\)[\s\S]*?discardPreparedPackage\s*\(\s*preparedUri\s*\)/,
    );
    expect(completion).toMatch(
      /result\.status\s*===\s*"stale"[\s\S]*?discardPreparedPackage\s*\(\s*preparedUri\s*\)/,
    );
    expect(completion).toMatch(
      /result\.status\s*===\s*"invalid-uri"[\s\S]*?discardPreparedPackage\s*\(\s*preparedUri\s*\)/,
    );
    expect(completion).toMatch(
      /!previousPackageStillUsed[\s\S]*?discardPreparedPackage\s*\(\s*expectedUri\s*\)/,
    );
  });
});
