import { readFileSync } from "node:fs";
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

  it("keeps renderer and pixel evidence fail-closed until a real Cubism render pass exists", () => {
    const compositor = read(
      "android",
      "app",
      "src",
      "main",
      "java",
      "com",
      "mobilelivecaster",
      "streaming",
      "AndroidSceneCompositor.kt"
    );
    const module = read(
      "android",
      "app",
      "src",
      "main",
      "java",
      "com",
      "mobilelivecaster",
      "streaming",
      "LiveCasterModule.kt"
    );

    expect(compositor).toContain('"sdk-bound-renderer-missing"');
    expect(compositor).toContain('"unavailable"');
    expect(compositor).toContain("renderMissingCount = live2dNodes.size");
    expect(compositor).not.toContain('rendererStatus = "ready"');
    expect(module).toContain('putString("live2dRendererStatus"');
    expect(module).toContain('putDouble("live2dRenderedPixelCount"');
    expect(module).toContain('putInt("live2dPoseAppliedSourceCount"');
    expect(module).toContain('putString("live2dSdkMode"');
    expect(module).toContain('putBoolean("live2dSdkReleaseTrustVerified"');
  });
});
