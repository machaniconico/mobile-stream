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
    expect(result.checks).toHaveLength(19);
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
