import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const mainRoot = join(repositoryRoot, "android", "app", "src", "main");
const cppRoot = join(mainRoot, "cpp");
const jniRoot = join(mainRoot, "jni");
const streamingRoot = join(mainRoot, "java", "com", "mobilelivecaster", "streaming");
const read = (...parts) => readFileSync(join(repositoryRoot, ...parts), "utf8");

const SDK_ONLY_SOURCES = ["Live2DOffscreenGlTarget.cpp", "CubismNativeLive2DRenderer.cpp"];
const NEW_NATIVE_SOURCES = [
  "CubismNativeLive2DRendererJni.cpp",
  "Live2DFrameReadback.cpp",
  "Live2DFrameReadback.hpp",
  "Live2DOffscreenGlTarget.cpp",
  "Live2DOffscreenGlTarget.hpp",
  "CubismNativeLive2DRenderer.cpp",
  "CubismNativeLive2DRenderer.hpp"
];

function listFiles(directory) {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

describe("Android Cubism OpenGL ES backend static contract", () => {
  it("compiles Cubism renderer sources only inside the verified SDK block", () => {
    const cpp = readFileSync(join(cppRoot, "CMakeLists.txt"), "utf8");
    for (const name of SDK_ONLY_SOURCES) expect(cpp, name).not.toContain(name);

    const jni = readFileSync(join(jniRoot, "CMakeLists.txt"), "utf8");
    const blockStart = jni.indexOf('include("${MLC_LIVE2D_NATIVE_CONFIG}")');
    const blockEnd = jni.indexOf("elseif(MLC_LIVE2D_NATIVE_REQUIRED)");
    expect(blockStart).toBeGreaterThanOrEqual(0);
    expect(blockEnd).toBeGreaterThan(blockStart);
    const block = jni.slice(blockStart, blockEnd);
    for (const name of SDK_ONLY_SOURCES) {
      expect(jni.indexOf(name), name).toBeGreaterThan(blockStart);
      expect(jni.indexOf(name), name).toBeLessThan(blockEnd);
      expect(jni.indexOf(name), `${name} must appear only once`).toBe(jni.lastIndexOf(name));
    }
    expect(block).toMatch(/\bEGL\b/);
    expect(jni.slice(0, blockStart)).not.toMatch(/\bEGL\b/);
    expect(jni.slice(blockEnd)).not.toMatch(/\bEGL\b/);

    expect(block).toContain("Live2dFrameworkShaderEmbed.cmake");
    expect(block).toContain("${CMAKE_CURRENT_BINARY_DIR}/generated");
    const embed = readFileSync(join(jniRoot, "Live2dFrameworkShaderEmbed.cmake"), "utf8");
    expect(embed).toContain("CMAKE_CURRENT_BINARY_DIR");
    expect(embed).not.toMatch(/CMAKE_(?:CURRENT_)?SOURCE_DIR/);
  });

  it("keeps the no-SDK JNI entry points fail-closed", () => {
    const jni = readFileSync(join(cppRoot, "CubismNativeLive2DRendererJni.cpp"), "utf8");
    const lines = jni.split("\n");
    const ifIndex = lines.findIndex((line) => line.trim() === "#if defined(MLC_LIVE2D_NATIVE_SDK_ENABLED)");
    expect(ifIndex).toBeGreaterThanOrEqual(0);
    const elseIndex = lines.findIndex((line, index) => index > ifIndex && line.trim() === "#else");
    expect(elseIndex).toBeGreaterThan(ifIndex);
    const endIndex = lines.findIndex((line, index) => index > elseIndex && line.trim().startsWith("#endif"));
    expect(endIndex).toBeGreaterThan(elseIndex);

    const unavailable = lines.slice(elseIndex, endIndex).join("\n");
    expect(unavailable).toContain("live2d-sdk-unavailable");
    expect(unavailable).toMatch(/return\s+0\s*;/);

    // Every include of a Cubism / SDK-only header must sit inside the SDK-enabled branch.
    const guardedRange = [ifIndex, elseIndex];
    lines.forEach((line, index) => {
      if (!/^\s*#\s*include\b/.test(line)) return;
      if (!/Cubism|Live2DOffscreenGlTarget|CubismNativeLive2DRenderer\.hpp|EGL|GLES/.test(line)) return;
      expect(index, `unguarded include: ${line}`).toBeGreaterThan(guardedRange[0]);
      expect(index, `unguarded include: ${line}`).toBeLessThan(guardedRange[1]);
    });
  });

  it("never terminates the shared EGL display or opens files from native code", () => {
    const forbidden = [
      "eglTerminate(",
      "fopen(",
      "ifstream",
      "AAssetManager",
      "NewGlobalRef",
      "AttachCurrentThread",
      "GetPrimitiveArrayCritical"
    ];
    for (const name of NEW_NATIVE_SOURCES) {
      const path = join(cppRoot, name);
      expect(existsSync(path), `${name} is missing`).toBe(true);
      const source = readFileSync(path, "utf8");
      for (const token of forbidden) expect(source, `${name} contains ${token}`).not.toContain(token);
    }
  });

  it("keeps the JNI class under R8 and loads the existing library", () => {
    const proguard = read("android", "app", "proguard-rules.pro");
    expect(proguard).toMatch(
      /-keep\s+class\s+com\.mobilelivecaster\.streaming\.CubismNativeLive2DRenderer\s*\{[^}]*native\s*<methods>\s*;/
    );
    const java = readFileSync(join(streamingRoot, "CubismNativeLive2DRenderer.java"), "utf8");
    expect(java).toContain('System.loadLibrary("livecaster_package_store")');
  });

  it("resolves model files only through the imported package policy", () => {
    const modelFiles = readFileSync(join(streamingRoot, "CubismNativeLive2DModelFiles.kt"), "utf8");
    const backend = readFileSync(join(streamingRoot, "CubismNativeLive2DBackend.kt"), "utf8");
    const combined = `${modelFiles}\n${backend}`;
    expect(combined).toContain("Live2DImportedPackageReferencePolicy.parse(");
    expect(combined).toContain("requireSafeRelativePath(");

    expect(backend).toContain("SceneStoreModule.SCENE_ASSETS_DIR");
    expect(read("android", "app", "src", "main", "java", "com", "mobilelivecaster", "streaming", "SceneStoreModule.kt")).toMatch(
      /internal\s+const\s+val\s+SCENE_ASSETS_DIR\b/
    );
  });

  it("passes the host frame readback suite", () => {
    const fixture = mkdtempSync(join(tmpdir(), "live2d-frame-readback-test-"));
    const runner = join(fixture, "host-runner.cpp");
    const binary = join(fixture, "host-runner");
    const compiler = process.env.CXX || "c++";
    writeFileSync(runner, hostRunner);
    try {
      execFileSync(
        compiler,
        [
          "-std=c++17",
          "-Wall",
          "-Wextra",
          "-Werror",
          "-I",
          cppRoot,
          runner,
          join(cppRoot, "Live2DFrameReadback.cpp"),
          "-o",
          binary
        ],
        { cwd: repositoryRoot, stdio: "pipe" }
      );
      execFileSync(binary, [], { cwd: repositoryRoot, stdio: "pipe" });
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  }, 30_000);
});

// Contract: Live2DFrameReadback.hpp exposes, in namespace live2d::readback,
//   std::int64_t flipRowsAndCountVisible(std::uint8_t* rgba, int width, int height);
// It reverses the row order in place (GL bottom-up -> top-down), keeps bytes inside a row
// unchanged, and returns the number of pixels whose alpha is strictly greater than 8.
const hostRunner = String.raw`
#include "Live2DFrameReadback.hpp"

#include <cstdint>
#include <iostream>
#include <vector>

using live2d::readback::flipRowsAndCountVisible;

static int failures = 0;
#define CHECK(condition)                                                        \
    do {                                                                        \
        if (!(condition)) {                                                     \
            std::cerr << "CHECK failed at line " << __LINE__ << ": " #condition "\n"; \
            ++failures;                                                         \
        }                                                                       \
    } while (0)

int main() {
    {
        // 2 wide x 3 high; every byte distinct so any in-row reordering is detected.
        std::vector<std::uint8_t> pixels(2 * 3 * 4);
        for (std::size_t i = 0; i < pixels.size(); ++i) pixels[i] = static_cast<std::uint8_t>(i + 1);
        const std::vector<std::uint8_t> original = pixels;
        flipRowsAndCountVisible(pixels.data(), 2, 3);
        for (int row = 0; row < 3; ++row) {
            for (int byte = 0; byte < 8; ++byte) {
                CHECK(pixels[row * 8 + byte] == original[(2 - row) * 8 + byte]);
            }
        }
    }
    {
        // Alpha threshold: 8 is invisible, 9 is visible.
        std::vector<std::uint8_t> pixels = {
            1, 2, 3, 8,
            4, 5, 6, 9,
        };
        CHECK(flipRowsAndCountVisible(pixels.data(), 2, 1) == 1);
    }
    {
        std::vector<std::uint8_t> pixels = {
            0, 0, 0, 0,    0, 0, 0, 255,
            0, 0, 0, 9,    0, 0, 0, 8,
        };
        CHECK(flipRowsAndCountVisible(pixels.data(), 2, 2) == 2);
    }
    {
        std::uint8_t sentinel = 0xAB;
        CHECK(flipRowsAndCountVisible(&sentinel, 0, 3) == 0);
        CHECK(sentinel == 0xAB);
    }
    if (failures != 0) return 1;
    std::cout << "host Live2D frame readback tests passed\n";
    return 0;
}
`;
