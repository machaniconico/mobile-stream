import { lstatSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { argv, cwd, exit } from "node:process";
import { pathToFileURL } from "node:url";
import yaml from "js-yaml";

const defaultCiPath = ".github/workflows/ci.yml";
const defaultIosNativePath = ".github/workflows/ios-native.yml";
const defaultAutoMergePath = ".github/workflows/auto-merge.yml";
const androidBuildCommand = "npm run verify:android-native";
const iosSwiftBehavioralTestCommand =
  "npm test -- scripts/native-ios-audio-pcm-queue.test.mjs scripts/native-audio-monitor-backpressure.test.mjs scripts/native-audio-monitor-recovery.test.mjs scripts/native-microphone-limiter.test.mjs scripts/native-microphone-noise-gate.test.mjs scripts/native-microphone-noise-gate-parity.test.mjs scripts/native-microphone-effects.test.mjs";

if (isDirectRun()) {
  exit(run());
}

function run() {
  let result;
  try {
    result = verifyRepoAutomation();
  } catch (error) {
    console.error("Repository automation verification failed:");
    console.error(`- ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }

  if (result.failures.length > 0) {
    console.error("Repository automation verification failed:");
    for (const failure of result.failures) {
      console.error(`- ${failure}`);
    }
    return 1;
  }

  console.log(`Repository automation verification passed (${result.checks.length} checks).`);
  return 0;
}

export function verifyRepoAutomation({
  ciPath = defaultCiPath,
  iosNativePath = defaultIosNativePath,
  autoMergePath = defaultAutoMergePath
} = {}) {
  const files = {
    ci: read(ciPath, "CI workflow"),
    iosNative: read(iosNativePath, "iOS native workflow"),
    autoMerge: read(autoMergePath, "Auto-merge workflow")
  };

  const checks = [
    check("CI keeps the required commercial gate job name", () => {
      expectIncludes(files.ci, "name: test");
    }),
    check("CI keeps enough timeout for Android native builds", () => {
      expectIncludes(files.ci, "timeout-minutes: 40");
    }),
    check("CI limits default token permissions", () => {
      expectIncludes(files.ci, "permissions:\n  contents: read");
    }),
    check("CI checks out full git history for secret history scanning", () => {
      expectIncludes(files.ci, "fetch-depth: 0");
    }),
    check("CI installs the pinned Gitleaks CLI", () => {
      expectIncludes(files.ci, "actions/setup-go@v5");
      expectIncludes(files.ci, "go-version: 1.24.x");
      expectIncludes(files.ci, "-X github.com/zricethezav/gitleaks/v8/version.Version=8.30.1");
      expectIncludes(files.ci, "github.com/zricethezav/gitleaks/v8@v8.30.1");
      expectIncludes(files.ci, "GITHUB_PATH");
    }),
    check("CI installs locked dependencies", () => {
      expectIncludes(files.ci, "npm ci");
    }),
    check("CI provisions Java and Android SDK for native builds", () => {
      expectIncludes(files.ci, "actions/setup-java@v4");
      expectIncludes(files.ci, "java-version: 17");
      expectIncludes(files.ci, 'sdkmanager "platforms;android-36" "build-tools;36.0.0" "ndk;27.1.12297006" "cmake;3.22.1"');
    }),
    check("CI runs repository automation safety audit", () => {
      expectIncludes(files.ci, "npm run verify:repo-automation");
    }),
    check("CI verifies release automation scripts", () => {
      expectIncludes(files.ci, "npm run verify:scripts");
    }),
    check("CI runs native release configuration audit", () => {
      expectIncludes(files.ci, "npm run verify:release-config");
    }),
    check("CI runs Gitleaks history scanning before source and bundle secret scanning", () => {
      expectIncludes(files.ci, "npm run verify:gitleaks-history");
      expectBefore(files.ci, "npm run verify:gitleaks-history", "npm run verify:source-secrets");
    }),
    check("CI runs unit tests, typecheck, web build, bundle size, RN bundles, and secret scan", () => {
      ["npm test", "npm run typecheck", "npm run build", "npm run verify:web-bundle-size", "npm run verify:rn", "npm run verify:source-secrets"].forEach(
        (command) => expectIncludes(files.ci, command)
      );
      expectBefore(files.ci, "npm run verify:rn", "npm run verify:source-secrets");
    }),
    check("CI checks for tracked Live2D Cubism SDK material", () => {
      expectIncludes(files.ci, "npm run verify:live2d-sdk-not-committed");
    }),
    check("CI builds the Android native debug app", () => {
      expectIncludes(files.ci, "npm run verify:android-native");
    }),
    check("CI caches Gradle and Robolectric Maven dependencies before Android native builds", () => {
      const { workflow, jobs } = parseWorkflow(files.ci);
      const buildJobs = jobs
        .map((job) => ({ job, buildIndexes: androidBuildStepIndexes(job) }))
        .filter(({ buildIndexes }) => buildIndexes.length > 0);
      if (buildJobs.length === 0) {
        throw new Error(`missing ${JSON.stringify(androidBuildCommand)}`);
      }
      if (getKeyCaseInsensitive(workflow, "defaults").found) {
        throw new Error(`workflow running ${JSON.stringify(androidBuildCommand)} must not define "defaults"`);
      }
      for (const { job, buildIndexes } of buildJobs) {
        verifyAndroidBuildJobCaches(jobs, job, buildIndexes);
      }
    }),
    check("iOS native workflow runs on macOS with locked dependencies", () => {
      expectIncludes(files.iosNative, "name: ios-native");
      expectIncludes(files.iosNative, "runs-on: macos-latest");
      expectIncludes(files.iosNative, "node-version: 22.11.0");
      expectIncludes(files.iosNative, "ruby/setup-ruby@v1");
      expectIncludes(files.iosNative, "bundler-cache: true");
      expectIncludes(files.iosNative, "npm ci");
    }),
    check("iOS native workflow installs pods and builds the simulator app", () => {
      expectIncludes(files.iosNative, "bundle exec pod install --project-directory=ios");
      expectIncludes(files.iosNative, "npm run verify:ios-native");
    }),
    check("iOS native workflow runs Swift behavioral tests on macOS", () => {
      expectIncludes(files.iosNative, iosSwiftBehavioralTestCommand);
      expectBefore(files.iosNative, iosSwiftBehavioralTestCommand, "npm run verify:ios-native");
    }),
    check("iOS native workflow limits default token permissions", () => {
      expectIncludes(files.iosNative, "permissions:\n  contents: read");
    }),
    check("Auto-merge is explicit opt-in only", () => {
      expectIncludes(files.autoMerge, "types: [opened, reopened, synchronize, ready_for_review, labeled, unlabeled]");
      expectIncludes(files.autoMerge, "contains(github.event.pull_request.labels.*.name, 'automerge')");
      expectIncludes(files.autoMerge, "!github.event.pull_request.draft");
      expectIncludes(files.autoMerge, "gh pr merge --auto --squash");
    })
  ];

  return {
    checks,
    failures: checks.flatMap((result) => (result.ok ? [] : [`${result.name}: ${result.error.message}`]))
  };
}

function read(path, label) {
  assertRegularSourceFile(path, label);
  return readFileSync(resolve(path), "utf8");
}

function assertRegularSourceFile(path, label) {
  assertNoSymlinkedParentDirectories(path, label);
  const stat = lstatSync(resolve(path));
  if (stat.isSymbolicLink()) {
    throw new Error(`${label} must not be a symbolic link: ${path}`);
  }
  if (!stat.isFile()) {
    throw new Error(`${label} must point to a file: ${path}`);
  }
}

function assertNoSymlinkedParentDirectories(path, label) {
  const relativePath = workspaceRelativePath(path);
  if (!relativePath) {
    return;
  }
  const parts = relativePath.split(sep).filter(Boolean);
  let currentPath = cwd();
  for (const part of parts.slice(0, -1)) {
    currentPath = join(currentPath, part);
    const stat = lstatExisting(currentPath);
    if (!stat) {
      return;
    }
    const displayPath = relative(cwd(), currentPath);
    if (stat.isSymbolicLink()) {
      throw new Error(`${label} path parent must not be a symbolic link: ${displayPath}`);
    }
    if (!stat.isDirectory()) {
      throw new Error(`${label} path parent must point to a directory: ${displayPath}`);
    }
  }
}

function workspaceRelativePath(path) {
  const absolutePath = resolve(path);
  const relativePath = relative(cwd(), absolutePath);
  if (relativePath === "") {
    return ".";
  }
  if (relativePath.startsWith("..") || relativePath === ".." || relativePath.includes(`..${sep}`)) {
    return null;
  }
  return relativePath;
}

function lstatExisting(path) {
  try {
    return lstatSync(resolve(path));
  } catch (error) {
    if (error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

function isDirectRun() {
  return Boolean(argv[1] && import.meta.url === pathToFileURL(argv[1]).href);
}

function check(name, assertion) {
  try {
    assertion();
    return { name, ok: true };
  } catch (error) {
    return { name, ok: false, error };
  }
}

function expectIncludes(value, needle) {
  if (!value.includes(needle)) {
    throw new Error(`missing ${JSON.stringify(needle)}`);
  }
}

// Fail closed: any step that mentions the Android native build must be the
// dedicated, unconditional command. Shell composition (operators, heredocs,
// env prefixes, quoting) is rejected instead of being interpreted.
function androidBuildStepIndexes(buildJob) {
  const indexes = [];
  buildJob.steps.forEach((step, index) => {
    const { found, value: script } = getKeyCaseInsensitive(step, "run");
    if (!found) {
      return;
    }
    if (typeof script !== "string") {
      throw new Error(`step "run" in job ${JSON.stringify(buildJob.id)} must be a string`);
    }
    // Strip shell line continuations before quotes/backslashes so a split
    // command (e.g. "verify:android-\<newline>native") is still detected.
    const normalized = script.replace(/\\\r?\n/g, "").replace(/[\\'"]/g, "");
    if (!/(?:^|[^A-Za-z0-9:_-])verify:android-native(?![A-Za-z0-9:_-])/.test(normalized)) {
      return;
    }
    // Trim only [ \t\n]: the shell treats Unicode spaces (e.g. NBSP) and "\r" literally.
    if (script.replace(/^[ \t\n]+|[ \t\n]+$/g, "") !== androidBuildCommand) {
      throw new Error(
        `Android native build step in job ${JSON.stringify(buildJob.id)} must be a dedicated ${JSON.stringify(androidBuildCommand)} command`
      );
    }
    indexes.push(index);
  });
  return indexes;
}

function verifyAndroidBuildJobCaches(jobs, buildJob, buildIndexes) {
  for (const key of ["if", "continue-on-error", "defaults"]) {
    if (getKeyCaseInsensitive(buildJob.job, key).found) {
      throw new Error(`job ${JSON.stringify(buildJob.id)} running ${JSON.stringify(androidBuildCommand)} must not define ${JSON.stringify(key)}`);
    }
  }
  for (const index of buildIndexes) {
    const step = buildJob.steps[index];
    if (getKeyCaseInsensitive(step, "if").found) {
      throw new Error(`${JSON.stringify(androidBuildCommand)} step must not define "if"`);
    }
    const extraKey = Object.keys(step).find((key) => !["name", "run"].includes(key.toLowerCase()));
    if (extraKey !== undefined) {
      throw new Error(`${JSON.stringify(androidBuildCommand)} step must not define ${JSON.stringify(extraKey)}`);
    }
  }
  const firstBuildIndex = buildIndexes[0];
  const checkoutIndex = buildJob.steps.findIndex(
    (step, index) =>
      index < firstBuildIndex && own(step, "uses") === "actions/checkout@v4" && !getKeyCaseInsensitive(step, "if").found
  );

  requireValidJobStep(jobs, buildJob, "actions/setup-java@v4", checkoutIndex, firstBuildIndex, {
    isRelevant: (step) => {
      const cache = own(stepWith(step), "cache");
      return typeof cache === "string" && cache.trim() === "gradle";
    },
    validate: (step) => {
      const setupJavaWith = stepWith(step);
      if (own(setupJavaWith, "cache") !== "gradle") {
        throw new Error('missing "cache: gradle"');
      }
      const dependencyPaths = own(setupJavaWith, "cache-dependency-path");
      if (typeof dependencyPaths !== "string") {
        throw new Error('missing "cache-dependency-path: |"');
      }
      // Literal block scalars ("|" / "|-") keep one path per line; folded scalars
      // (">" / ">-") join them into one line and must fail.
      const dependencyPathLines = dependencyPaths.split("\n");
      if (dependencyPathLines[dependencyPathLines.length - 1] === "") {
        dependencyPathLines.pop();
      }
      const trimmedDependencyPathLines = dependencyPathLines.map((line) => line.trim());
      const excludedLine = trimmedDependencyPathLines.find((line) => line.startsWith("!"));
      if (excludedLine !== undefined) {
        throw new Error(`"cache-dependency-path" must not contain exclusion ${JSON.stringify(excludedLine)}`);
      }
      expectLineIncludes(trimmedDependencyPathLines, "android/**/*.gradle*");
      expectLineIncludes(trimmedDependencyPathLines, "android/gradle/wrapper/gradle-wrapper.properties");
    }
  });

  requireValidJobStep(jobs, buildJob, "actions/cache@v4", checkoutIndex, firstBuildIndex, {
    isRelevant: (step) => {
      const cachePath = own(stepWith(step), "path");
      return typeof cachePath === "string" && cachePath.split(/\r?\n/).some((line) => line.trim() === "~/.m2/repository");
    },
    missingRelevantError: 'missing "path: ~/.m2/repository"',
    validate: (step) => {
      const cacheWith = stepWith(step);
      if (own(cacheWith, "path") !== "~/.m2/repository") {
        throw new Error('missing "path: ~/.m2/repository"');
      }
      const expectedKey =
        "robolectric-m2-${{ runner.os }}-${{ hashFiles('android/**/*.gradle*', 'android/gradle/wrapper/gradle-wrapper.properties') }}";
      if (own(cacheWith, "key") !== expectedKey) {
        throw new Error(`missing "key: ${expectedKey}"`);
      }
      const { found: hasLookupOnly, value: lookupOnly } = getKeyCaseInsensitive(cacheWith, "lookup-only");
      if (hasLookupOnly) {
        if (lookupOnly !== false && lookupOnly !== "false") {
          throw new Error('actions/cache@v4 must not enable "lookup-only"');
        }
      }
    }
  });
}

// Passes when any step in the build job using `uses` is valid and appears
// strictly after the earliest unconditional checkout step and before the
// earliest Android build step. Otherwise reports the diagnostic of
// the first relevant candidate (or `missingRelevantError` when none is).
function requireValidJobStep(jobs, buildJob, uses, checkoutIndex, firstBuildIndex, { isRelevant, validate, missingRelevantError }) {
  const candidates = [];
  buildJob.steps.forEach((step, index) => {
    if (own(step, "uses") === uses) {
      candidates.push({ step, index });
    }
  });
  if (candidates.length === 0) {
    if (jobs.some((job) => job.steps.some((step) => own(step, "uses") === uses))) {
      throw new Error(`${uses} step must be in the same job as ${JSON.stringify(androidBuildCommand)}`);
    }
    throw new Error(`missing ${JSON.stringify(uses)}`);
  }
  if (checkoutIndex === -1) {
    throw new Error("actions/checkout@v4 step must appear before Gradle and Robolectric cache steps");
  }
  // A relevant cache step before checkout restores into an empty workspace; reject
  // it even when a valid copy also appears after checkout.
  const earlyRelevant = candidates.find(({ step, index }) => {
    if (index > checkoutIndex) {
      return false;
    }
    try {
      return isRelevant(step);
    } catch {
      return true;
    }
  });
  if (earlyRelevant) {
    throw new Error(`${uses} step must appear after "actions/checkout@v4"`);
  }
  const failures = candidates.map(({ step, index }) => {
    try {
      if (getKeyCaseInsensitive(step, "if").found) {
        throw new Error(`${uses} step must not define "if"`);
      }
      validate(step);
      if (index <= checkoutIndex) {
        throw new Error(`${uses} step must appear after "actions/checkout@v4"`);
      }
      if (index >= firstBuildIndex) {
        throw new Error(`${uses} step must appear before ${JSON.stringify(androidBuildCommand)}`);
      }
      return null;
    } catch (error) {
      return { step, error };
    }
  });
  if (failures.some((failure) => failure === null)) {
    return;
  }
  const relevant = failures.find(({ step }) => {
    try {
      return isRelevant(step);
    } catch {
      // Fail closed: an unreadable candidate (e.g. case-colliding keys) reports its own error.
      return true;
    }
  });
  if (relevant) {
    throw relevant.error;
  }
  if (missingRelevantError !== undefined) {
    throw new Error(missingRelevantError);
  }
  throw failures[0].error;
}

function parseWorkflow(content) {
  const workflow = toNullPrototype(yaml.load(content));
  if (!isMapping(workflow)) {
    throw new Error("workflow must be a YAML mapping");
  }
  return { workflow, jobs: parseWorkflowJobs(workflow) };
}

function parseWorkflowJobs(workflow) {
  const { found: hasJobs, value: workflowJobs } = getKeyCaseInsensitive(workflow, "jobs");
  if (hasJobs) {
    if (!isMapping(workflowJobs)) {
      throw new Error('"jobs" must be a YAML mapping');
    }
    return Object.keys(workflowJobs).map((id) => {
      const job = workflowJobs[id];
      if (!isMapping(job)) {
        throw new Error(`job ${JSON.stringify(id)} must be a YAML mapping`);
      }
      const { found: hasSteps, value: jobSteps } = getKeyCaseInsensitive(job, "steps");
      return { id, job, steps: hasSteps ? workflowSteps(jobSteps, id) : [] };
    });
  }
  const { found: hasWorkflowSteps, value: workflowLevelSteps } = getKeyCaseInsensitive(workflow, "steps");
  if (hasWorkflowSteps) {
    return [{ id: "default", job: workflow, steps: workflowSteps(workflowLevelSteps, "default") }];
  }
  throw new Error('missing "jobs"');
}

// Rebuilds parsed YAML with null-prototype mappings so keys such as
// "__proto__" stay ordinary own properties and never inherit values.
function toNullPrototype(value) {
  if (Array.isArray(value)) {
    return value.map(toNullPrototype);
  }
  if (isMapping(value)) {
    const mapping = Object.create(null);
    const seen = new Set();
    for (const key of Object.keys(value)) {
      const lowerKey = key.toLowerCase();
      if (seen.has(lowerKey)) {
        throw new Error(`duplicate key ${JSON.stringify(key)} (case-insensitive collision)`);
      }
      seen.add(lowerKey);
      mapping[key] = toNullPrototype(value[key]);
    }
    return mapping;
  }
  return value;
}

// GitHub Actions keys are case-insensitive, so "PATH" and "path" name the same
// input. Colliding keys in one mapping are ambiguous and rejected.
function getKeyCaseInsensitive(mapping, name) {
  const lowerName = name.toLowerCase();
  const matches = Object.keys(mapping).filter((key) => key.toLowerCase() === lowerName);
  if (matches.length > 1) {
    throw new Error(`duplicate case-colliding keys ${matches.map((key) => JSON.stringify(key)).join(" and ")}`);
  }
  return matches.length === 1 ? { found: true, value: mapping[matches[0]] } : { found: false, value: undefined };
}

function own(mapping, key) {
  return getKeyCaseInsensitive(mapping, key).value;
}

function workflowSteps(steps, jobId) {
  if (!Array.isArray(steps)) {
    throw new Error(`job ${JSON.stringify(jobId)} steps must be a YAML sequence`);
  }
  for (const step of steps) {
    if (!isMapping(step)) {
      throw new Error(`job ${JSON.stringify(jobId)} steps must be YAML mappings`);
    }
  }
  return steps;
}

function stepWith(step) {
  const value = own(step, "with");
  if (value === undefined || value === null) {
    return Object.create(null);
  }
  if (!isMapping(value)) {
    throw new Error(`${own(step, "uses")} "with" must be a YAML mapping`);
  }
  return value;
}

function isMapping(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype;
}

function expectLineIncludes(lines, needle) {
  if (!lines.includes(needle)) {
    throw new Error(`missing ${JSON.stringify(needle)}`);
  }
}

function expectBefore(value, left, right) {
  const leftIndex = value.indexOf(left);
  const rightIndex = value.indexOf(right);
  if (leftIndex < 0) {
    throw new Error(`missing ${JSON.stringify(left)}`);
  }
  if (rightIndex < 0) {
    throw new Error(`missing ${JSON.stringify(right)}`);
  }
  if (leftIndex >= rightIndex) {
    throw new Error(`${JSON.stringify(left)} must appear before ${JSON.stringify(right)}`);
  }
}
