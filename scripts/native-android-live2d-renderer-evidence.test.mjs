import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (...parts) => readFileSync(join(repositoryRoot, ...parts), "utf8");

describe("Android Live2D native renderer evidence", () => {
  it("links Cubism only through the ignored verified local configuration", () => {
    const cmake = read("android", "app", "src", "main", "jni", "CMakeLists.txt");
    const validation = read(
      "android",
      "app",
      "src",
      "main",
      "jni",
      "Live2dNativeSdkValidation.cmake"
    );
    const buildVerification = read(
      "android",
      "app",
      "src",
      "main",
      "jni",
      "Live2dNativeSdkBuildVerification.cmake"
    );

    expect(cmake).toContain(".artifacts/live2d-native-sdk/live2d-native-sdk.cmake");
    expect(cmake).toContain(".artifacts/live2d-native-sdk/ready.json");
    expect(cmake).toContain("if(MLC_LIVE2D_NATIVE_REQUIRED AND");
    expect(cmake).toContain('EXISTS "${MLC_LIVE2D_NATIVE_CONFIG}" AND');
    expect(cmake).toContain("string(JSON MLC_LIVE2D_NATIVE_READY_FINGERPRINT");
    expect(cmake).toContain("file(SHA256 \"${MLC_LIVE2D_NATIVE_CONFIG}\"");
    expect(cmake).toContain("MLC_LIVE2D_NATIVE_READY_ANDROID_CMAKE_SHA256");
    expect(cmake).toContain("MLC_LIVE2D_NATIVE_READY_SDK_ROOT_SHA256");
    expect(cmake).toContain("string(SHA256 MLC_LIVE2D_NATIVE_SDK_ROOT_SHA256");
    expect(cmake).toContain("mlc_live2d_verify_linked_source_tree(");
    expect(cmake).toContain("mlc_live2d_verify_bound_file(");
    expect(cmake).toContain("mlc_live2d_require_supported_android_abi(");
    expect(cmake).toContain("mlc_live2d_add_build_verification_target(");
    expect(cmake).toContain("add_dependencies(livecaster_package_store mlc_live2d_verify_sdk_inputs)");
    expect(cmake).toContain("add_dependencies(Framework mlc_live2d_verify_sdk_inputs)");
    expect(cmake).toContain('"${MLC_LIVE2D_NATIVE_READY_FINGERPRINT}" STREQUAL "${MLC_LIVE2D_NATIVE_SDK_FINGERPRINT}"');
    expect(cmake).toContain("MLC_LIVE2D_NATIVE_RELEASE_REQUIRED");
    expect(cmake).toContain('MLC_LIVE2D_NATIVE_SDK_MODE STREQUAL "release"');
    expect(cmake).toContain("MLC_LIVE2D_NATIVE_SDK_RELEASE_TRUST_VERIFIED");

    const gradle = read("android", "app", "build.gradle");
    expect(gradle).toContain('tasks.register("configureVerifiedLive2dNativeSdk", Exec)');
    expect(gradle).toContain('rootProject.file("../scripts/configure-live2d-native-sdk.mjs")');
    expect(gradle).toContain('command.add("--release")');
    expect(gradle).toContain('task.name.startsWith("configureCMake")');
    expect(gradle).toContain("gradle.taskGraph.whenReady");
    expect(gradle).toContain("releaseTaskInGraph(gradle.taskGraph)");
    expect(gradle).not.toContain("gradle.startParameter.taskNames");
    expect(cmake).toContain("MLC_LIVE2D_NATIVE_SDK_VERIFIED");
    expect(cmake).not.toContain("{64}");
    expect(validation).toContain("string(LENGTH \"${value}\" value_length)");
    expect(validation).toContain('MATCHES "^[0-9a-f]+$"');
    expect(validation).toContain("file(GLOB_RECURSE linked_source_files");
    expect(validation).toContain("file(SHA256 \"${bound_path}\"");
    expect(validation).toContain("is not covered by the verified Live2D SDK fingerprint");
    expect(validation).toContain("add_custom_target(\"${target_name}\" ALL");
    expect(buildVerification).toContain("mlc_live2d_verify_linked_source_tree(");
    expect(buildVerification).toContain("mlc_live2d_verify_bound_file(");
    expect(cmake).not.toContain("MLC_LIVE2D_CORE_LIBRARY_CANDIDATES");
    expect(cmake).toContain("MLC_LIVE2D_NATIVE_REQUIRED");
    expect(cmake).toContain("Live2DCubismCore");
    expect(cmake).toContain("CSM_TARGET_ANDROID_ES2");
    expect(cmake).toContain("MLC_LIVE2D_NATIVE_SDK_ENABLED=1");
  });

  it("reports an unavailable SDK from the no-SDK binary instead of fabricating readiness", () => {
    const probe = read("android", "app", "src", "main", "cpp", "Live2DNativeSdkProbe.cpp");

    expect(probe).toContain("#if defined(MLC_LIVE2D_NATIVE_SDK_ENABLED)");
    expect(probe).toContain("return JNI_FALSE;");
    expect(probe).toContain("return 0;");
    expect(probe).toContain('MLC_LIVE2D_NATIVE_SDK_FINGERPRINT ""');
    expect(probe).toContain('MLC_LIVE2D_NATIVE_SDK_MODE "none"');
    expect(probe).toContain("MLC_LIVE2D_NATIVE_SDK_RELEASE_TRUST_VERIFIED 0");
    expect(probe).not.toContain("return JNI_TRUE;");
  });

  it("exposes exactly one production Live2D backend behind the SDK availability check", () => {
    const streamingFiles = listKotlinFiles(streamingMainDir);
    const compositor = readStreaming("AndroidSceneCompositor.kt");
    const module = readStreaming("LiveCasterModule.kt");
    const allStreaming = streamingFiles.map((file) => readFileSync(file, "utf8"));

    expect(
      allStreaming.some(
        (source) => source.includes('"sdk-bound-renderer-missing"') && source.includes('"unavailable"')
      )
    ).toBe(true);
    expect(allStreaming.some((source) => /rendererStatus\s*=\s*"ready"/.test(source))).toBe(false);

    const mainJavaFiles = listFiles(join(repositoryRoot, "android", "app", "src", "main", "java")).filter((file) =>
      /\.(kt|java)$/.test(file)
    );
    const backendNameFiles = mainJavaFiles.filter((file) =>
      /\boverride\s+va[lr]\s+backendName\b/.test(readFileSync(file, "utf8"))
    );
    expect(backendNameFiles.map((file) => file.split("/").pop())).toEqual(["CubismNativeLive2DBackend.kt"]);
    expect(readFileSync(backendNameFiles[0], "utf8")).toMatch(
      /override\s+va[lr]\s+backendName\b[^\n=]*=\s*Live2DRenderBackendNames\.CUBISM_OPENGLES\b/
    );

    const backend = readStreaming("Live2DRenderBackend.kt");
    const provider = backend.match(/object\s+Live2DProductionBackendProvider\s*\{[^\n]*\}/);
    expect(provider).not.toBeNull();
    expect(provider[0]).toMatch(/fun\s+create\([^)]*\)[^=\n]*=\s*CubismNativeLive2DBackendProvider\.resolve\(/);

    const mainRoot = join(repositoryRoot, "android", "app", "src", "main");
    const literalFiles = listFiles(mainRoot).filter(
      (file) =>
        /\.(kt|java|cpp|hpp|h|cmake|txt|xml|gradle|pro)$/.test(file) &&
        readFileSync(file, "utf8").includes('"cubism-native-opengles"')
    );
    expect(literalFiles.map((file) => file.split("/").pop())).toEqual(["Live2DRenderBackend.kt"]);
    expect(backend.split('"cubism-native-opengles"').length - 1).toBe(1);

    expect(compositor).not.toContain('rendererStatus = "ready"');
    expect(module).toContain('putString("live2dRendererStatus"');
    expect(module).toContain('putDouble("live2dRenderedPixelCount"');
    expect(module).toContain('putInt("live2dPoseAppliedSourceCount"');
    expect(module).toContain('putString("live2dSdkMode"');
    expect(module).toContain('putBoolean("live2dSdkReleaseTrustVerified"');
  });

  it("keeps the fake Live2D backend out of shipped sources and out of the release gate", () => {
    const mainRoot = join(repositoryRoot, "android", "app", "src", "main");
    const mainFiles = listFiles(mainRoot).filter((file) => /\.(kt|java|cpp|h|mm|ts|json|xml|gradle)$/.test(file));
    const offenders = mainFiles.filter((file) => {
      const source = readFileSync(file, "utf8");
      return source.includes("fake-test-pattern") || /Fake\w*Live2D/.test(source);
    });
    expect(offenders).toEqual([]);

    const installers = mainFiles.filter((file) =>
      readFileSync(file, "utf8").includes("installBackendFactoryForTest(")
    );
    expect(installers.map((file) => file.split("/").pop())).toEqual(["AndroidLive2DRenderer.kt"]);

    const fake = read(
      "android",
      "app",
      "src",
      "test",
      "java",
      "com",
      "mobilelivecaster",
      "streaming",
      "FakeLive2DRenderBackend.kt"
    );
    const fakeName = fake.match(/const\s+val\s+BACKEND_NAME\s*=\s*"([^"]+)"/)?.[1];
    expect(fakeName).toBeTruthy();
    const gate = read("src", "domain", "commercialReleaseGate.ts");
    expect(gate).toContain('"cubism-native-metal"');
    expect(gate).toContain('"cubism-native-opengles"');
    expect(fakeName).not.toBe("cubism-native-metal");
    expect(fakeName).not.toBe("cubism-native-opengles");
  });

  it("routes live2d through both compositor paths and the shared lifecycle", () => {
    const compositor = readStreaming("AndroidSceneCompositor.kt");
    const filterBlock = functionBlock(compositor, "private fun createFilter(");
    const canvasBlock = functionBlock(compositor, "private fun createCanvasBitmap(");

    expect(filterBlock).toContain('"live2d" ->');
    expect(filterBlock).toContain("createLive2DFilter(");
    expect(functionBlock(compositor, "private fun createLive2DFilter(")).toContain("createLive2DBitmap(");
    expect(canvasBlock).toContain('"live2d" ->');
    expect(canvasBlock).toContain("createLive2DBitmap(");

    expect(functionBlock(compositor, "fun release(")).toContain("AndroidLive2DRenderer.release()");
    expect(functionBlock(compositor, "fun setVrmFrameReadyListener(")).toContain(
      "AndroidLive2DRenderer.setFrameReadyListener("
    );
  });

  it("adds no Cubism or JNI code to the renderer skeleton", () => {
    const skeletonFiles = listKotlinFiles(streamingMainDir).filter((file) => {
      const name = file.split("/").pop();
      return /^AndroidLive2DRender.*\.kt$/.test(name) || name === "Live2DRenderBackend.kt";
    });
    const names = skeletonFiles.map((file) => file.split("/").pop());
    expect(names).toContain("Live2DRenderBackend.kt");
    expect(names).toContain("AndroidLive2DRenderCoordinator.kt");
    expect(names).toContain("AndroidLive2DRenderer.kt");

    const forbiddenPatterns = [
      /\bexternal\s+fun\b/,
      /\bSystem\s*\.\s*load(?:Library)?\s*\(/,
      /\bandroid\.opengl\b/,
      /\bjavax\.microedition\.khronos\b/,
      /\bGLES\d{2}(?:Ext)?\b/,
      /\bEGL(?:\d{2}|Ext|Context|Display|Surface|Config)\b/,
      /\bGL(?:Utils|SurfaceView)\b/,
      /\bcsm[A-Z]\w*/,
      /\bLive2DCubism\w*/,
      /\bcom\.live2d\b/
    ];
    for (const file of skeletonFiles) {
      const source = readFileSync(file, "utf8");
      for (const pattern of forbiddenPatterns) {
        expect(pattern.test(source), `${file} matches ${pattern}`).toBe(false);
      }
    }
    expect(readStreaming("Live2DRenderBackend.kt")).toContain(
      'const val CUBISM_OPENGLES = "cubism-native-opengles"'
    );
  });
});

const streamingMainDir = join(
  repositoryRoot,
  "android",
  "app",
  "src",
  "main",
  "java",
  "com",
  "mobilelivecaster",
  "streaming"
);

function readStreaming(name) {
  return readFileSync(join(streamingMainDir, name), "utf8");
}

function listFiles(directory) {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

function listKotlinFiles(directory) {
  return listFiles(directory).filter((file) => file.endsWith(".kt"));
}

// Returns the source from the function header to the next top-level (4-space indented) member.
function functionBlock(source, header) {
  const start = source.indexOf(header);
  expect(start, `${header} not found`).toBeGreaterThanOrEqual(0);
  const rest = source.slice(start + header.length);
  const next = rest.search(/\n    (?:private |internal |fun |override |data |class |object |val |var |@)/);
  return source.slice(start, next === -1 ? source.length : start + header.length + next);
}
