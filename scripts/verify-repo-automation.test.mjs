import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, afterEach } from "vitest";
import { verifyRepoAutomation } from "./verify-repo-automation.mjs";

const fixtureRoot = ".artifacts/verify-repo-automation-test";
const ciPath = `${fixtureRoot}/ci.yml`;
const iosNativePath = `${fixtureRoot}/ios-native.yml`;
const autoMergePath = `${fixtureRoot}/auto-merge.yml`;
const iosSwiftBehavioralTestCommand =
  "npm test -- scripts/native-ios-audio-pcm-queue.test.mjs scripts/native-audio-monitor-backpressure.test.mjs scripts/native-audio-monitor-recovery.test.mjs scripts/native-microphone-limiter.test.mjs scripts/native-microphone-noise-gate.test.mjs scripts/native-microphone-noise-gate-parity.test.mjs scripts/native-microphone-effects.test.mjs";

describe("repository automation verifier", () => {
  afterEach(() => {
    rmSync(fixtureRoot, { recursive: true, force: true });
  });

  it("passes repository automation fixtures that keep commercial gates enabled", () => {
    writeWorkflowFixtures();

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([]);
    expect(result.checks).toHaveLength(20);
  });

  it("rejects CI fixtures that drop Gradle dependency caching", () => {
    writeWorkflowFixtures({ ci: ciFixture().replace("      cache: gradle\n", "") });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: missing "cache: gradle"'
    );
  });

  it("rejects CI fixtures that drop the Robolectric Maven repository cache", () => {
    writeWorkflowFixtures({ ci: ciFixture().replace("      path: ~/.m2/repository\n", "") });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: missing "path: ~/.m2/repository"'
    );
  });

  it("rejects CI fixtures that comment out Gradle dependency caching", () => {
    writeWorkflowFixtures({ ci: ciFixture().replace("cache: gradle", "# cache: gradle") });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: missing "cache: gradle"'
    );
  });

  it("rejects CI fixtures that use an incorrect Maven cache directory", () => {
    writeWorkflowFixtures({ ci: ciFixture().replace("path: ~/.m2/repository", "path: ~/.m2/repository-old") });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: missing "path: ~/.m2/repository"'
    );
  });

  it("rejects CI fixtures with a broken Gradle dependency glob in the setup-java step", () => {
    writeWorkflowFixtures({ ci: ciFixture().replace("android/**/*.gradle*", "absent/**") });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: missing "android/**/*.gradle*"'
    );
  });

  it("rejects CI fixtures that disable the Robolectric cache step with if: false", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace("actions/cache@v4", "actions/cache@v4\n    if: false")
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: actions/cache@v4 step must not define "if"'
    );
  });

  it("rejects CI fixtures that disable the setup-java cache step with if: false", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace("actions/setup-java@v4", "actions/setup-java@v4\n    if: false")
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: actions/setup-java@v4 step must not define "if"'
    );
  });

  it("rejects CI fixtures that disable the Robolectric cache step with a quoted if key", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace("actions/cache@v4", 'actions/cache@v4\n    "if": false')
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: actions/cache@v4 step must not define "if"'
    );
  });

  it("rejects CI fixtures that disable the setup-java cache step with a quoted if key", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace("actions/setup-java@v4", "actions/setup-java@v4\n    'if': false")
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: actions/setup-java@v4 step must not define "if"'
    );
  });

  it("rejects CI fixtures that fold the Gradle cache dependency paths into one line", () => {
    writeWorkflowFixtures({ ci: ciFixture().replace("cache-dependency-path: |", "cache-dependency-path: >") });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: missing "android/**/*.gradle*"'
    );
  });

  it("rejects CI fixtures that extend the Maven cache path with a plain scalar continuation", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace("      path: ~/.m2/repository\n", "      path: ~/.m2/repository\n        -old\n")
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: missing "path: ~/.m2/repository"'
    );
  });

  it("rejects CI fixtures that hide a Maven cache path suffix behind a non-ASCII space before #", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace("path: ~/.m2/repository", "path: ~/.m2/repository #old")
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: missing "path: ~/.m2/repository"'
    );
  });

  it("rejects CI fixtures that only mention the Android native build in a YAML comment", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace(
        "  - run: npm run verify:android-native",
        "  - run: echo skipped # npm run verify:android-native"
      )
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: missing "npm run verify:android-native"'
    );
  });

  it("passes jobs-shaped CI fixtures that keep caches in the Android native build job", () => {
    writeWorkflowFixtures({ ci: ciJobsFixture() });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([]);
  });

  it("rejects CI fixtures that move the Android native build into a different job than the caches", () => {
    const ci = ciJobsFixture();
    expect(ci).toContain("      - name: Setup Android SDK");
    writeWorkflowFixtures({
      ci: ci.replace(
        "      - name: Setup Android SDK",
        "  android:\n    runs-on: ubuntu-latest\n    steps:\n      - name: Setup Android SDK"
      )
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: actions/setup-java@v4 step must be in the same job as "npm run verify:android-native"'
    ]);
  });

  it("passes CI fixtures that quote the Gradle cache value", () => {
    writeWorkflowFixtures({ ci: ciFixture().replace("cache: gradle", 'cache: "gradle"') });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([]);
  });

  it("passes CI fixtures that strip the final newline of the Gradle cache dependency paths", () => {
    writeWorkflowFixtures({ ci: ciFixture().replace("cache-dependency-path: |", "cache-dependency-path: |-") });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([]);
  });

  it("rejects CI fixtures that fold and strip the Gradle cache dependency paths into one line", () => {
    writeWorkflowFixtures({ ci: ciFixture().replace("cache-dependency-path: |", "cache-dependency-path: >-") });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: missing "android/**/*.gradle*"'
    );
  });

  it("rejects CI fixtures that hide the Android native build behind a shell comment after a separator", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace(
        "  - run: npm run verify:android-native",
        '  - run: "true;# ignored ; npm run verify:android-native"'
      )
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      `CI caches Gradle and Robolectric Maven dependencies before Android native builds: Android native build step in job "default" must be a dedicated "npm run verify:android-native" command`
    );
  });

  it("rejects CI fixtures that only mention the Android native build inside a quoted string", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace(
        "  - run: npm run verify:android-native",
        "  - run: echo 'x; npm run verify:android-native ; y'"
      )
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      `CI caches Gradle and Robolectric Maven dependencies before Android native builds: Android native build step in job "default" must be a dedicated "npm run verify:android-native" command`
    );
  });

  it("rejects CI fixtures that disable the Android native build job with a job-level if", () => {
    const ci = ciJobsFixture();
    expect(ci).toContain("  test:\n");
    writeWorkflowFixtures({ ci: ci.replace("  test:\n", "  test:\n    if: false\n") });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: job "test" running "npm run verify:android-native" must not define "if"'
    ]);
  });

  it("rejects CI fixtures with a second Android native build job that lacks caches", () => {
    writeWorkflowFixtures({
      ci: `${ciJobsFixture()}\n  other:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm run verify:android-native\n`
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: actions/setup-java@v4 step must be in the same job as "npm run verify:android-native"'
    ]);
  });

  it("rejects CI fixtures that make the Robolectric cache lookup-only", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace("      path: ~/.m2/repository\n", "      path: ~/.m2/repository\n      lookup-only: true\n")
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: actions/cache@v4 must not enable "lookup-only"'
    );
  });

  it("passes CI fixtures that explicitly keep Robolectric cache restores enabled", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace("      path: ~/.m2/repository\n", "      path: ~/.m2/repository\n      lookup-only: false\n")
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([]);
  });

  it("rejects CI fixtures that hide the Maven cache path under a __proto__ key", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace("      path: ~/.m2/repository\n", "      __proto__:\n            path: ~/.m2/repository\n")
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: missing "path: ~/.m2/repository"'
    );
  });

  it("rejects CI fixtures with duplicate YAML keys", () => {
    writeWorkflowFixtures({ ci: ciFixture().replace("      cache: gradle\n", "      cache: gradle\n      cache: maven\n") });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(
      result.failures.some(
        (failure) =>
          failure.startsWith("CI caches Gradle and Robolectric Maven dependencies before Android native builds: ") &&
          failure.includes("duplicated mapping key")
      )
    ).toBe(true);
  });

  it("rejects CI fixtures that compose the Android native build after a shell operator (B14)", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace("  - run: npm run verify:android-native", "  - run: true || npm run verify:android-native")
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(dedicatedBuildFailure("default"));
  });

  it("rejects CI fixtures that only mention the Android native build inside a heredoc (B15)", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace(
        "  - run: npm run verify:android-native",
        "  - run: |\n      cat <<EOF\n      npm run verify:android-native\n      EOF"
      )
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(dedicatedBuildFailure("default"));
  });

  it("rejects CI fixtures that add an env-prefixed Android native build before the Maven cache (B16)", () => {
    const ci = ciFixture();
    expect(ci).toContain("  - uses: actions/cache@v4\n");
    writeWorkflowFixtures({
      ci: ci.replace("  - uses: actions/cache@v4\n", "  - run: CI=true npm run verify:android-native\n  - uses: actions/cache@v4\n")
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(dedicatedBuildFailure("default"));
  });

  it("rejects CI fixtures that add a dedicated Android native build before the Maven cache", () => {
    const ci = ciFixture();
    expect(ci).toContain("  - uses: actions/cache@v4\n");
    writeWorkflowFixtures({
      ci: ci.replace("  - uses: actions/cache@v4\n", "  - run: npm run verify:android-native\n  - uses: actions/cache@v4\n")
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: actions/cache@v4 step must appear before "npm run verify:android-native"'
    ]);
  });

  it("rejects CI fixtures with an uncached job that runs a quoted Android native build script (B17)", () => {
    writeWorkflowFixtures({
      ci: `${ciJobsFixture()}\n  other:\n    runs-on: ubuntu-latest\n    steps:\n      - run: 'npm run "verify:android-native"'\n`
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([dedicatedBuildFailure("other")]);
  });

  it("rejects CI fixtures that override the shell of the Android native build step", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace(
        "  - run: npm run verify:android-native",
        '  - run: npm run verify:android-native\n    shell: "true {0}"'
      )
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: "npm run verify:android-native" step must not define "shell"'
    ]);
  });

  it("rejects CI fixtures that split the Android native build with a shell line continuation before the Maven cache (B19)", () => {
    const ci = ciFixture();
    expect(ci).toContain("  - uses: actions/cache@v4\n");
    writeWorkflowFixtures({
      ci: ci.replace(
        "  - uses: actions/cache@v4\n",
        "  - run: |\n      npm run verify:android-\\\n      native\n  - uses: actions/cache@v4\n"
      )
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([dedicatedBuildFailure("default")]);
  });

  it("rejects CI fixtures with a non-string run before the Maven cache (B20)", () => {
    const ci = ciFixture();
    expect(ci).toContain("  - uses: actions/cache@v4\n");
    writeWorkflowFixtures({
      ci: ci.replace("  - uses: actions/cache@v4\n", "  - run: [npm run verify:android-native]\n  - uses: actions/cache@v4\n")
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: step "run" in job "default" must be a string'
    ]);
  });

  it("rejects CI fixtures whose Android native build has a trailing non-ASCII space (B21)", () => {
    const ci = ciFixture();
    expect(ci).toContain("  - run: npm run verify:android-native");
    writeWorkflowFixtures({
      ci: ci.replace("  - run: npm run verify:android-native", '  - run: "npm run verify:android-native\\u00A0"')
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([dedicatedBuildFailure("default")]);
  });

  it("rejects CI fixtures whose Android native build is prefixed with a carriage return (B22)", () => {
    const ci = ciFixture();
    expect(ci).toContain("  - run: npm run verify:android-native");
    writeWorkflowFixtures({
      ci: ci.replace("  - run: npm run verify:android-native", '  - run: "\\rnpm run verify:android-native"')
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([dedicatedBuildFailure("default")]);
  });

  it("rejects CI fixtures that enable lookup-only with an upper-case key (B24a)", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace("      path: ~/.m2/repository\n", "      path: ~/.m2/repository\n      LOOKUP-ONLY: true\n")
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: actions/cache@v4 must not enable "lookup-only"'
    );
  });

  it("rejects CI fixtures that disable the Robolectric cache step with an upper-case IF key (B24b)", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace("actions/cache@v4", "actions/cache@v4\n    IF: false")
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: actions/cache@v4 step must not define "if"'
    );
  });

  it("rejects CI fixtures with case-colliding path and PATH inputs (B24c)", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace("      path: ~/.m2/repository\n", "      path: ~/.m2/repository\n      PATH: ~/.other\n")
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: duplicate key "PATH" (case-insensitive collision)'
    );
  });

  it("rejects CI fixtures with a case-colliding cache step before the valid Maven cache (B24d)", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace(
        "  - uses: actions/cache@v4\n",
        "  - uses: actions/cache@v4\n    with: {path: ~/.m2/repository, PATH: other, key: other}\n  - uses: actions/cache@v4\n"
      )
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: duplicate key "PATH" (case-insensitive collision)'
    );
  });

  it("rejects CI fixtures that exclude paths from the Gradle cache dependency paths (B26)", () => {
    writeWorkflowFixtures({
      ci: ciFixture().replace(
        "        android/gradle/wrapper/gradle-wrapper.properties\n",
        "        android/gradle/wrapper/gradle-wrapper.properties\n        !android/**\n"
      )
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: "cache-dependency-path" must not contain exclusion "!android/**"'
    );
  });

  it("rejects CI fixtures with a non-mapping Date step (B27)", () => {
    writeWorkflowFixtures({ ci: ciFixture().replace("steps:\n", "steps:\n  - 2026-12-16\n") });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: job "default" steps must be YAML mappings'
    );
  });

  it("rejects CI fixtures that restore the Robolectric Maven cache before checkout (B28a)", () => {
    const ci = ciFixture();
    const cacheBlock = ci.slice(ci.indexOf("  - uses: actions/cache@v4\n"), ci.indexOf("  - run: sdkmanager"));
    expect(cacheBlock).toContain("path: ~/.m2/repository");
    writeWorkflowFixtures({
      ci: ci.replace(cacheBlock, "").replace("steps:\n", `steps:\n${cacheBlock}`)
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: actions/cache@v4 step must appear after "actions/checkout@v4"'
    );
  });

  it("rejects CI fixtures that set up the Gradle cache before checkout (B28b)", () => {
    const ci = ciFixture();
    const setupJavaBlock = ci.slice(ci.indexOf("  - uses: actions/setup-java@v4\n"), ci.indexOf("  - uses: actions/cache@v4\n"));
    expect(setupJavaBlock).toContain("cache: gradle");
    writeWorkflowFixtures({
      ci: ci.replace(setupJavaBlock, "").replace("steps:\n", `steps:\n${setupJavaBlock}`)
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: actions/setup-java@v4 step must appear after "actions/checkout@v4"'
    );
  });

  it("rejects CI fixtures that copy the Robolectric Maven cache before checkout while keeping the original (B28c)", () => {
    const ci = ciFixture();
    const cacheBlock = ci.slice(ci.indexOf("  - uses: actions/cache@v4\n"), ci.indexOf("  - run: sdkmanager"));
    expect(cacheBlock).toContain("path: ~/.m2/repository");
    writeWorkflowFixtures({
      ci: ci.replace("steps:\n", `steps:\n${cacheBlock}`)
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: actions/cache@v4 step must appear after "actions/checkout@v4"'
    );
  });

  it("rejects CI fixtures that copy the Gradle setup-java cache before checkout while keeping the original (B28d)", () => {
    const ci = ciFixture();
    const setupJavaBlock = ci.slice(ci.indexOf("  - uses: actions/setup-java@v4\n"), ci.indexOf("  - uses: actions/cache@v4\n"));
    expect(setupJavaBlock).toContain("cache: gradle");
    writeWorkflowFixtures({
      ci: ci.replace("steps:\n", `steps:\n${setupJavaBlock}`)
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: actions/setup-java@v4 step must appear after "actions/checkout@v4"'
    );
  });

  it("rejects a pre-checkout setup-java copy whose cache value has a trailing newline (B28e)", () => {
    const ci = ciFixture();
    const setupJavaBlock = ci.slice(ci.indexOf("  - uses: actions/setup-java@v4\n"), ci.indexOf("  - uses: actions/cache@v4\n"));
    const trimmedCacheBlock = setupJavaBlock.replace("cache: gradle", 'cache: "gradle\\n"');
    expect(trimmedCacheBlock).toContain('cache: "gradle\\n"');
    writeWorkflowFixtures({
      ci: ci.replace("steps:\n", `steps:\n${trimmedCacheBlock}`)
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: actions/setup-java@v4 step must appear after "actions/checkout@v4"'
    );
  });

  it("rejects a pre-checkout cache copy whose path value has a trailing newline (B28f)", () => {
    const ci = ciFixture();
    const cacheBlock = ci.slice(ci.indexOf("  - uses: actions/cache@v4\n"), ci.indexOf("  - run: sdkmanager"));
    const trimmedPathBlock = cacheBlock.replace("path: ~/.m2/repository", 'path: "~/.m2/repository\\n"');
    expect(trimmedPathBlock).toContain('path: "~/.m2/repository\\n"');
    writeWorkflowFixtures({
      ci: ci.replace("steps:\n", `steps:\n${trimmedPathBlock}`)
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: actions/cache@v4 step must appear after "actions/checkout@v4"'
    );
  });

  it("passes CI fixtures with an unrelated step that echoes verify:android-native-report (B25)", () => {
    const ci = ciFixture();
    expect(ci).toContain("  - uses: actions/cache@v4\n");
    writeWorkflowFixtures({
      ci: ci.replace("  - uses: actions/cache@v4\n", "  - run: echo verify:android-native-report\n  - uses: actions/cache@v4\n")
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([]);
  });

  it("passes CI fixtures with an unrelated step that mentions android-native", () => {
    const ci = ciFixture();
    expect(ci).toContain("  - uses: actions/cache@v4\n");
    writeWorkflowFixtures({
      ci: ci.replace("  - uses: actions/cache@v4\n", "  - run: echo android-native-report\n  - uses: actions/cache@v4\n")
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([]);
  });

  it("passes CI fixtures with an unrelated actions/cache@v4 step before the Maven cache (B18)", () => {
    const ci = ciFixture();
    expect(ci).toContain("  - uses: actions/cache@v4\n");
    writeWorkflowFixtures({
      ci: ci.replace(
        "  - uses: actions/cache@v4\n",
        "  - uses: actions/cache@v4\n    with:\n      path: ~/.other\n      key: other\n  - uses: actions/cache@v4\n"
      )
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([]);
  });

  it("rejects CI fixtures whose only Maven cache follows an unrelated cache and is disabled", () => {
    const ci = ciFixture();
    writeWorkflowFixtures({
      ci: ci.replace(
        "  - uses: actions/cache@v4\n",
        "  - uses: actions/cache@v4\n    with:\n      path: ~/.other\n      key: other\n  - uses: actions/cache@v4\n    if: false\n"
      )
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([
      'CI caches Gradle and Robolectric Maven dependencies before Android native builds: actions/cache@v4 step must not define "if"'
    ]);
  });

  it("passes CI fixtures with an additional setup-java step before the Gradle-cached one", () => {
    const ci = ciFixture();
    expect(ci).toContain("  - uses: actions/setup-java@v4\n");
    writeWorkflowFixtures({
      ci: ci.replace(
        "  - uses: actions/setup-java@v4\n",
        "  - uses: actions/setup-java@v4\n    with:\n      java-version: 21\n  - uses: actions/setup-java@v4\n"
      )
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toEqual([]);
  });

  it("rejects CI fixtures that drop Android native build coverage", () => {
    writeWorkflowFixtures({ ci: ciFixture().replace("  - run: npm run verify:android-native", "") });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI builds the Android native debug app: missing "npm run verify:android-native"'
    );
  });

  it("rejects CI fixtures that drop source and bundle secret scanning", () => {
    writeWorkflowFixtures({ ci: ciFixture().replace("  - run: npm run verify:source-secrets", "") });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI runs unit tests, typecheck, web build, bundle size, RN bundles, and secret scan: missing "npm run verify:source-secrets"'
    );
  });

  it("rejects CI fixtures that drop the Live2D Cubism SDK commit guard", () => {
    writeWorkflowFixtures({ ci: ciFixture().replace("  - run: npm run verify:live2d-sdk-not-committed", "") });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI checks for tracked Live2D Cubism SDK material: missing "npm run verify:live2d-sdk-not-committed"'
    );
  });

  it("rejects CI fixtures that use a shallow checkout for history scanning", () => {
    writeWorkflowFixtures({ ci: ciFixture().replace("      fetch-depth: 0", "      fetch-depth: 1") });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI checks out full git history for secret history scanning: missing "fetch-depth: 0"'
    );
  });

  it("rejects CI fixtures that drop Gitleaks history scanning", () => {
    writeWorkflowFixtures({ ci: ciFixture().replace("  - run: npm run verify:gitleaks-history", "") });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI runs Gitleaks history scanning before source and bundle secret scanning: missing "npm run verify:gitleaks-history"'
    );
  });

  it("rejects CI fixtures that drop the pinned Gitleaks install", () => {
    writeWorkflowFixtures({ ci: ciFixture().replace("  - uses: actions/setup-go@v5", "  - uses: actions/setup-go@v4") });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'CI installs the pinned Gitleaks CLI: missing "actions/setup-go@v5"'
    );
  });

  it("rejects iOS native workflow fixtures that drop simulator build coverage", () => {
    writeWorkflowFixtures({ iosNative: iosNativeFixture().replace("      - run: npm run verify:ios-native", "") });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      'iOS native workflow installs pods and builds the simulator app: missing "npm run verify:ios-native"'
    );
  });

  it("rejects iOS native workflow fixtures that skip Swift behavioral tests", () => {
    writeWorkflowFixtures({
      iosNative: iosNativeFixture().replace(
        `      - run: ${iosSwiftBehavioralTestCommand}\n`,
        "",
      ),
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      `iOS native workflow runs Swift behavioral tests on macOS: missing "${iosSwiftBehavioralTestCommand}"`,
    );
  });

  it("rejects iOS native workflow fixtures that skip microphone gate behavior", () => {
    writeWorkflowFixtures({
      iosNative: iosNativeFixture().replace(" scripts/native-microphone-noise-gate.test.mjs", ""),
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      `iOS native workflow runs Swift behavioral tests on macOS: missing "${iosSwiftBehavioralTestCommand}"`,
    );
  });

  it("rejects iOS native workflow fixtures that skip monitor backpressure behavior", () => {
    writeWorkflowFixtures({
      iosNative: iosNativeFixture().replace(" scripts/native-audio-monitor-backpressure.test.mjs", ""),
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      `iOS native workflow runs Swift behavioral tests on macOS: missing "${iosSwiftBehavioralTestCommand}"`,
    );
  });

  it("rejects iOS native workflow fixtures that skip monitor recovery behavior", () => {
    writeWorkflowFixtures({
      iosNative: iosNativeFixture().replace(" scripts/native-audio-monitor-recovery.test.mjs", ""),
    });

    const result = verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath });

    expect(result.failures).toContain(
      `iOS native workflow runs Swift behavioral tests on macOS: missing "${iosSwiftBehavioralTestCommand}"`,
    );
  });

  it("rejects symlinked CI workflow files before reading linked targets", () => {
    const outsideCi = `${fixtureRoot}/outside-ci.yml`;
    writeWorkflowFixtures({ ci: null });
    writeFileSync(outsideCi, ciFixture());
    symlinkSync(resolve(outsideCi), ciPath);

    expect(() => verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath })).toThrow(
      `CI workflow must not be a symbolic link: ${ciPath}`
    );
  });

  it("rejects dangling symlinked CI workflow files", () => {
    const missingCi = `${fixtureRoot}/missing-ci.yml`;
    writeWorkflowFixtures({ ci: null });
    symlinkSync(resolve(missingCi), ciPath);

    expect(() => verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath })).toThrow(
      `CI workflow must not be a symbolic link: ${ciPath}`
    );
  });

  it("rejects auto-merge workflows under symlinked parents", () => {
    const realParent = `${fixtureRoot}/real-parent`;
    const linkParent = `${fixtureRoot}/link-parent`;
    const linkedAutoMergePath = `${linkParent}/auto-merge.yml`;
    writeWorkflowFixtures();
    mkdirSync(realParent, { recursive: true });
    writeFileSync(`${realParent}/auto-merge.yml`, autoMergeFixture());
    symlinkSync(resolve(realParent), linkParent, "dir");

    expect(() => verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath: linkedAutoMergePath })).toThrow(
      `Auto-merge workflow path parent must not be a symbolic link: ${linkParent}`
    );
  });

  it("rejects workflow paths that point to directories", () => {
    writeWorkflowFixtures({ ci: null });
    mkdirSync(ciPath, { recursive: true });

    expect(() => verifyRepoAutomation({ ciPath, iosNativePath, autoMergePath })).toThrow(
      `CI workflow must point to a file: ${ciPath}`
    );
  });
});

function dedicatedBuildFailure(jobId) {
  return `CI caches Gradle and Robolectric Maven dependencies before Android native builds: Android native build step in job ${JSON.stringify(jobId)} must be a dedicated "npm run verify:android-native" command`;
}

function writeWorkflowFixtures({ ci = ciFixture(), iosNative = iosNativeFixture(), autoMerge = autoMergeFixture() } = {}) {
  mkdirSync(fixtureRoot, { recursive: true });
  if (ci !== null) {
    writeFileSync(ciPath, ci);
  }
  if (iosNative !== null) {
    writeFileSync(iosNativePath, iosNative);
  }
  if (autoMerge !== null) {
    writeFileSync(autoMergePath, autoMerge);
  }
}

function ciFixture() {
  return [
    "permissions:",
    "  contents: read",
    "name: test",
    "timeout-minutes: 40",
    "steps:",
    "  - uses: actions/checkout@v4",
    "    with:",
    "      fetch-depth: 0",
    "  - uses: actions/setup-go@v5",
    "    with:",
    "      go-version: 1.24.x",
    '  - run: go install -ldflags "-X github.com/zricethezav/gitleaks/v8/version.Version=8.30.1" github.com/zricethezav/gitleaks/v8@v8.30.1',
    '  - run: echo "$(go env GOPATH)/bin" >> "$GITHUB_PATH"',
    "  - uses: actions/setup-java@v4",
    "    with:",
    "      java-version: 17",
    "      cache: gradle",
    "      cache-dependency-path: |",
    "        android/**/*.gradle*",
    "        android/gradle/wrapper/gradle-wrapper.properties",
    "  - uses: actions/cache@v4",
    "    with:",
    "      path: ~/.m2/repository",
    "      key: robolectric-m2-${{ runner.os }}-${{ hashFiles('android/**/*.gradle*', 'android/gradle/wrapper/gradle-wrapper.properties') }}",
    "      restore-keys: |",
    "        robolectric-m2-${{ runner.os }}-",
    '  - run: sdkmanager "platforms;android-36" "build-tools;36.0.0" "ndk;27.1.12297006" "cmake;3.22.1"',
    "  - run: npm ci",
    "  - run: npm run verify:repo-automation",
    "  - run: npm run verify:scripts",
    "  - run: npm run verify:release-config",
    "  - run: npm run verify:gitleaks-history",
    "  - run: npm test",
    "  - run: npm run typecheck",
    "  - run: npm run build",
    "  - run: npm run verify:web-bundle-size",
    "  - run: npm run verify:rn",
    "  - run: npm run verify:source-secrets",
    "  - run: npm run verify:live2d-sdk-not-committed",
    "  - run: npm run verify:android-native"
  ].join("\n");
}

function ciJobsFixture() {
  const lines = ciFixture().split("\n");
  const stepsIndex = lines.indexOf("steps:");
  const sdkIndex = lines.findIndex((line) => line.startsWith('  - run: sdkmanager "platforms;android-36"'));
  const jobLines = lines.slice(stepsIndex).map((line) => `    ${line}`);
  jobLines.splice(sdkIndex - stepsIndex, 0, "      - name: Setup Android SDK", "        uses: android-actions/setup-android@v3");
  return [
    ...lines.slice(0, stepsIndex).filter((line) => line !== "name: test" && line !== "timeout-minutes: 40"),
    "jobs:",
    "  test:",
    "    name: test",
    "    runs-on: ubuntu-latest",
    "    timeout-minutes: 40",
    ...jobLines
  ].join("\n");
}

function iosNativeFixture() {
  return [
    "name: iOS Native",
    "permissions:",
    "  contents: read",
    "jobs:",
    "  ios-native:",
    "    name: ios-native",
    "    runs-on: macos-latest",
    "    steps:",
    "      - uses: actions/setup-node@v4",
    "        with:",
    "          node-version: 22.11.0",
    "      - uses: ruby/setup-ruby@v1",
    "        with:",
    "          bundler-cache: true",
    "      - run: npm ci",
    `      - run: ${iosSwiftBehavioralTestCommand}`,
    "      - run: bundle exec pod install --project-directory=ios",
    "      - run: npm run verify:ios-native"
  ].join("\n");
}

function autoMergeFixture() {
  return [
    "on:",
    "  pull_request:",
    "    types: [opened, reopened, synchronize, ready_for_review, labeled, unlabeled]",
    "jobs:",
    "  enable-auto-merge:",
    "    if: contains(github.event.pull_request.labels.*.name, 'automerge') && !github.event.pull_request.draft",
    "    steps:",
    "      - run: gh pr merge --auto --squash"
  ].join("\n");
}
