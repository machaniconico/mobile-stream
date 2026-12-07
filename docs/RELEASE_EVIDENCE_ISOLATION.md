# Isolate release-evidence tests

Some release tests write synthetic files to the default `.artifacts/` release paths and restore the originals in teardown. An interrupted run can leave fixtures there. The distribution, dashboard, and screenshot checks can pass on those fixtures; that is not release approval.

Run those tests in a throwaway checkout of the candidate commit, not in the checkout collecting commercial evidence:

```sh
candidate="$(git rev-parse HEAD)"
scratch="$(mktemp -d)"
git clone --local --no-hardlinks --no-checkout . "$scratch/repo"
cd "$scratch/repo"
git checkout --detach "$candidate"
npm ci
keytool -genkeypair -keystore android/app/debug.keystore -alias androiddebugkey \
  -storepass android -keypass android -dname 'CN=Android Debug,O=Android,C=US' \
  -keyalg RSA -validity 30
npx --no-install vitest run scripts/create-release-evidence-package.test.mjs \
  scripts/verify-release-report.test.mjs scripts/verify-store-submission-approval.test.mjs \
  scripts/verify-release-candidate.test.mjs
```

The checkout uses the committed candidate, not uncommitted edits. The throwaway debug key is for synthetic APK fixtures only; do not copy signing credentials, production support bundles, or existing `.artifacts/` into it.

Generate release evidence separately from signed builds and real devices. Do not submit artifacts referenced from a `*-test` directory. Require the final release-candidate and commercial support-bundle checks for the same candidate before approving a release.
