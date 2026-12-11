# Native Live2D Integration

## Current production boundary

MobileLiveCaster transports a validated Cubism `model3.json` URI and the current
face-tracking pose through the render graph. Android and iOS can import an entire
model folder into private native storage so that `.moc3`, textures, expressions,
motions, physics, and pose files retain their package-relative paths.

Development builds configured with a verified Cubism Native SDK can render
Live2D pixels on Android and iOS. Public release requires Live2D publication
approval, a release-trusted SDK, native model/render/pixel evidence, and physical
stream validation on both platforms.

## Android OpenGL ES backend

An Android build with a verified Cubism Native SDK renders imported packages
through the existing Live2D compositor paths. The backend uses an EGL pbuffer
and publishes 512 × 768 transparent, premultiplied frames with the model canvas
centered and fitted to the output. It applies the resolved pose parameters and
the optional package pose3 part configuration. A blank pose renders the
neutral model and contributes zero pose applications to release evidence.
Motion, expressions, physics, breathing and autonomous blinking are separate
from this backend.

The coordinator throttles draws to about 5.5 fps. On failure the overlay is
transparent and a new request can retry after three seconds. The renderer bounds
moc data to 32 MiB and textures to 16 images, a 2048-pixel long edge and 64 MiB
of decoded data. CMake embeds shaders from the verified SDK into build output.
Builds without the SDK report the renderer as unavailable. A development SDK
build can report rendered frames while the commercial release gate still
requires release trust.

### Android emulator RTMP proof

With the licensed Cubism Native SDK already available locally, run:

```sh
MLC_LIVE2D_SDK_ROOT=/path/to/CubismSdkForNative \
  MLC_LIVE2D_SDK_LICENSE_ACCEPTED=1 npm run e2e:android-live2d-emulator
```

The runner starts its own `Medium_Phone_API_36.1` AVD on emulator port 5580 by default.
If the port is occupied, set `E2E_ANDROID_EMULATOR_PORT` to a free emulator port.
It reinstalls the debug app, stages Haru in private app storage, and checks at
least 30 seconds of local RTMP ingest. After capture, the runner stops the stream
to flush pending evidence, stops the app and live logcat, and dumps a PID-filtered
snapshot to `evidence-logcat.txt`. It clears app data and removes the staged sample
on exit. The capture, logcat files, and report are under
`.artifacts/e2e-android-live2d/run.*`.

Live2D renders are on demand. The evidence reflects startup and later pose
renders, including automatic blinks. The captured video shows continued
compositing during the stream.

The verifier applies the Live2D gate criteria to the last `ready` record and
requires at least one such record. Every record must have status `ready` or
`loading` and must report no positive render failure count. The final record
may have at most one pending render (attempts minus successes), and its SDK
mode, availability, Core version, fingerprint verification, release trust, and
renderer backend must match the selected record. The JSON report gives the
selected record's one-based index, total record count, and reasons for each rule.

`.artifacts/e2e-android-live2d/` is gitignored and contains renderings of the
licensed sample. Keep it private and delete it after review.

`PASS: live2d e2e pipeline-proof-release-blocked` confirms the Android Live2D
pipeline and every Live2D gate criterion except the release SDK mode and release
trust checks. Physical-device validation and release-mode SDK proof remain pending.

## iOS Metal backend

The ReplayKit Broadcast Upload Extension uses `cubism-native-metal` in builds
configured with the verified SDK. The resolver and compositor evidence share
the same compiled SDK status. The host publishes 19 renderer evidence fields
under `composition`.

| Fields | Meaning |
| --- | --- |
| `live2dRendererStatus`, `live2dRendererBackend` | Renderer readiness and backend identity |
| `live2dSdkAvailable`, `live2dSdkCoreVersion`, `live2dSdkFingerprintVerified`, `live2dSdkMode`, `live2dSdkReleaseTrustVerified` | Compiled SDK presence, Core version, fingerprint verification, build mode, and release trust |
| `live2dModelLoadedCount`, `live2dRenderedSourceCount`, `live2dRenderMissingCount`, `live2dPoseAppliedSourceCount` | Sources with loaded models, rendered pixels, missing renders, and applied poses |
| `live2dRenderFailureCount`, `live2dRenderAttemptCount`, `live2dRenderSuccessCount`, `live2dRenderedPixelCount` | Render outcomes, attempts, and produced pixels |
| `live2dRenderCoalescedRequestCount`, `live2dLastRenderDurationMs`, `live2dMaxRenderDurationMs`, `live2dLastRenderFailureCode` | Coalesced requests, last and maximum draw duration, and the last bounded failure code |

The host checks each field against its allowed values and accepts only actual
booleans and integer numbers from 0 through 9,007,199,254,740,991. Invalid
fields use their fallback, except a present invalid failure code becomes
`render-failure`. When the runtime snapshot has `stale: true`, all 19 fields
use fallback F. Renderer status is `unavailable` when there are Live2D sources
and `not-required` otherwise. The missing-render count equals the Live2D
source count. Backend, SDK mode, and failure code are `none`. Other numbers are
zero and all booleans are false. The existing source count, pose payload counts,
and runtime statuses keep their usual values.

### Local SDK-enabled simulator build (J4)

On a Mac with Xcode and the iOS dependencies installed, point to the licensed
SDK outside the repository and run:

```sh
export MLC_LIVE2D_SDK_ROOT=/absolute/path/to/CubismSdkForNative
export MLC_LIVE2D_SDK_LICENSE_ACCEPTED=1
MLC_LIVE2D_NATIVE_REQUIRED=1 npm run verify:ios-native
node scripts/verify-ios-live2d-appex.mjs --expect=sdk
```

The Extension verifier checks for the `csmGetVersion` symbol and
`FrameworkMetallibs/MetalShaders.metallib` in the build output.

### Physical iOS device evidence (L1–L7)

Use an SDK-enabled Debug build on a physical iPhone. Import Haru, add one
visible Live2D source, and activate that scene before starting a private stream.
The verifier fails if records for scenes with no Live2D nodes (`not-required`)
are included.

1. **L1, pipeline.** Stream for at least 30 seconds, then collect evidence
   from the Extension category `LiveCasterLive2DEvidence`. It emits via
   `Logger.info` in Debug builds only. Recovery of those info-level entries
   from a physical device is unverified. Extract the JSON message from each
   entry in capture order so the file contains one JSON object per line.
   The verifier expects the iOS log prefixes to be removed. Run the command
   below and expect `pipeline-proof-release-blocked` with exit 0. Release
   proof remains pending Live2D publication approval and release trust.
2. **L2, memory.** Record the minimum host-reported `availableMemoryBytes`
   during the same stream. Confirm the Extension stays alive and the final
   `lastRenderFailureCode` is `none`.
3. **L3, latency.** Read the final evidence. Check the steady-state
   `lastRenderDurationMs` against the provisional 50 ms limit and record
   `maxRenderDurationMs`.
4. **L4, host independence.** Terminate the host during the private stream and
   confirm the stream continues with the avatar still visible at the receiver.
5. **L5, visual output.** Capture the received image and check that the avatar
   is upright, has no black or white fringe, and aligns with the scene node bounds.
6. **L6, dropped frames.** Run 60-second streams with and without Live2D.
   Confirm the dropped-frame rate rises by at most one percentage point.
7. **L7, pose.** Open and close your mouth while streaming. Confirm the mouth
   moves in the received video and `poseAppliedSourceCount` equals 1.

```sh
node scripts/verify-android-live2d-e2e-evidence.mjs \
  --evidence=/path/to/live2d-ios-evidence.jsonl \
  --expected-sources=1 --expected-backend=cubism-native-metal
```

## Official SDK boundary

Cubism SDK for Native has three relevant parts:

- Cubism Core: proprietary native model and vertex-calculation library.
- Cubism Native Framework: model control, motion, physics, effects, and renderers.
- Samples: official platform integration examples.

Cubism Core is not available from the public GitHub repositories. Download the
official Cubism SDK for Native package only after reviewing and accepting both
Live2D software license agreements. Keep the extracted SDK outside this Git
repository.

Expected local environment:

```sh
export MLC_LIVE2D_SDK_ROOT=/absolute/path/to/CubismSdkForNative
export MLC_LIVE2D_SDK_LICENSE_ACCEPTED=1
npm run verify:live2d-native-sdk
npm run configure:live2d-native-sdk
```

The verifier structurally checks the Core header, OpenGL and Metal Framework
sources, every regular file under `Framework` and `Core/include` that can affect
the native build, Core libraries for the app's supported Android `arm64-v8a`,
`x86`, and `x86_64` builds, iOS device and Apple-silicon simulator libraries,
path ownership, symlinks, bounded file sizes, and SHA-256 fingerprints. Unlisted
or uncommitted Framework changes therefore change the release fingerprint. Android
Core selection is limited to those three verified ABIs; the generated binding records
the exact selected relative path, size, and SHA-256 instead of searching arbitrary ABI
directories at CMake time. It does not
download, copy, or publish the SDK, establish license entitlement, or grant
publication approval.

After that verification succeeds, the configuration command verifies the same
SDK a second time at its resolved package root and atomically generates these
local-only files:

- `.artifacts/live2d-native-sdk/manifest.json`
- `.artifacts/live2d-native-sdk/live2d-native-sdk.cmake`
- `.artifacts/live2d-native-sdk/live2d-native-sdk.xcconfig`
- `.artifacts/live2d-native-sdk/ready.json`

The CMake include and xcconfig expose
`MLC_LIVE2D_NATIVE_SDK_VERIFIED`, `MLC_LIVE2D_NATIVE_SDK_ROOT`, and
`MLC_LIVE2D_NATIVE_SDK_FINGERPRINT`, plus verification mode and release-trust
state. The manifest also records the resolved
absolute package root. `ready.json` is written last and intentionally contains
no absolute path; schema 3 retains the mode, fingerprint, SDK basename,
release-trust status, a one-way SDK-root hash, the linked-source tree hash/count/size,
and hashes of the generated
manifest, CMake include, and xcconfig. A failed verification or write removes the
ready marker, so partial, mixed-generation, or old files cannot be treated as a
complete configuration.

Generation accepts only the fixed `.artifacts/live2d-native-sdk` output,
rejects symbolic links and path traversal, writes files with mode `0600` where
the platform supports it, and never prints the absolute SDK root or publication
approval identifier. `.artifacts` remains Git-ignored. Normal web and native
build commands do not invoke this generator unless Live2D is explicitly enabled.
Set `MLC_LIVE2D_NATIVE_REQUIRED=1` to make Gradle rerun the verifier/generator
before every Android CMake configuration and enable the SDK. Android then
consumes the generated CMake include only when both it and `ready.json` exist,
hashes the CMake include before loading it, then requires matching schema,
configuration hash, SDK-root hash, fingerprint, mode, and trust state before
linking Core/Framework. The shared CMake validator checks SHA-256 length and alphabet,
re-fingerprints every regular `Core/include` and `Framework` input during configuration
and again through an always-run dependency before every native build, and rechecks the
selected ABI Core file's path, size, and hash. A same-root mutation after generation or
after CMake configuration therefore fails before compilation/linking. Unsupported ABIs fail instead of searching for an
unattested Core binary. Gradle detects release work from the resolved task graph,
including abbreviated task selectors, runs the release verifier, and requires a
release-mode, release-trusted configuration. Runtime evidence separately retains
the SDK mode and release-trust result.
Without the flag, Android ignores the generated configuration. The iOS Broadcast
Upload Extension consumes the generated xcconfig through its build configuration
wrappers. An SDK-disabled build uses the stub bridge.

The current official Native Core redistribution list does not include an
Android `armeabi-v7a` artifact. The app therefore excludes that ABI instead of
shipping an Android variant that could silently lose Native Live2D support.

Before a release build that includes Native Live2D, record the approval or
agreement identifier supplied through the Live2D publication process. Release
mode also requires a reviewed, committed trust attestation; an arbitrary
environment value cannot make structural test fixtures pass the production
gate.

```sh
export MLC_LIVE2D_PUBLICATION_LICENSE_ID=your-issued-reference
npm run verify:live2d-native-sdk
node -e 'const {createHash}=require("node:crypto"); const value=process.env.MLC_LIVE2D_PUBLICATION_LICENSE_ID?.trim(); if(!value) process.exit(1); console.log(createHash("sha256").update(value).digest("hex"))'
npm run verify:live2d-native-sdk:release
npm run configure:live2d-native-sdk:release
```

Use the development verifier's SDK fingerprint and the approval-reference hash
to create `config/live2d-release-trust.json` from
`config/live2d-release-trust.example.json`, then commit that hash-only file
through the release approval review. Release mode requires the working file to
exactly match the version tracked in the repository root's current Git `HEAD`,
then requires exact matches for both values. An untracked, modified, or merely
generated local attestation is rejected. The raw identifier, SDK path, and
approval reference are never printed or committed by the verifier.
Release configuration generation calls that same release verifier and will not
write `ready.json` unless the committed fingerprint attestation and approval
reference both match.

## Model package import

The mobile picker accepts a Cubism model folder, not an isolated
`model3.json`. Both platforms copy it into a private transaction directory and
inspect the completed copy before publication. iOS publishes with an exclusive
directory rename followed by a durable commit marker. Android reserves the
final package name with an exclusive `mkdirat`; an exact commit marker is the
publication point and normal success additionally synchronizes the package and
storage directories. If a later durability confirmation reports an error, the
native store revalidates the parent, storage, and transaction identities, exact
markers, cleanup state, and every sealed file before the importer returns the
already-published URI instead of leaking an unreachable quota entry.

The import fails closed for:

- missing or ambiguous `*.model3.json` manifests;
- missing `FileReferences.Moc` or textures;
- absolute, remote, parent-directory, or otherwise escaping references;
- referenced files that are absent from the copied package;
- malformed UTF-8 in `model3.json`;
- symbolic links;
- more than 16 directory levels, 1,024 total entries, or 512 files;
- a file over 64 MiB, a manifest over 2 MiB, or a package over 256 MiB.

Committed package retention is separately bounded to 64 imported packages and
512 MiB total per platform. An import that would exceed either retained quota is
rejected; the importer does not silently evict another model. The native discard
API only removes a package-prefixed directory beneath app-owned scene storage
when given its contained `model3.json` URI.

Imports run on one bounded native I/O lane per platform, reject overlapping
package imports, retain iOS security-scoped access for the complete copy, and
stream files through size-checked staging rather than copying an unbounded file
on the picker callback thread. Motion sound references are validated together
with model, texture, expression, motion, physics, pose, user-data, and display
information files. iOS also coordinates the selected folder read with
`NSFileCoordinator` using `.withoutChanges` and accepts only an active
security-scoped URL or an app-owned source. iOS pins the selected root directory
with a descriptor and opens every descendant component with `openat` and
`O_NOFOLLOW`; file descriptor identity, type, size, modification time, and
change time must remain stable through the read. Android accepts Live2D folders
only as `content://` document trees returned by the system folder picker;
manually entered `file://` URIs and absolute paths are rejected. Its API-24
POSIX store holds a bounded advisory `flock` on the opened app-files parent
directory, pins the parent, scene-storage, and transaction device/inode
identities, and revalidates those mappings around every mutation. Destination
components are created or opened relative to held descriptors with
`mkdirat`/`openat`, `O_NOFOLLOW`, and exclusive file creation. Every copied file
is identity-checked, size-checked, sealed, and synchronized before validation;
format and commit markers are reserved from source input and written through
the transaction descriptor. Retained quota scans count only exact committed
packages. Recovery quarantines and resumes deletion only for identity-matched,
ownership-marked incomplete transactions; unknown, substituted, symlinked, or
markerless non-empty package entries fail closed. Discard follows the same
commit-marker, manifest, identity, quarantine, and descriptor-relative deletion
rules instead of recursively deleting a mutable path. The custom Android CMake
entry point retains React Native New Architecture `appmodules` and autolinking
while packaging the package store as a separate JNI shared library.

Cancellation leaves the existing scene unchanged. Async results are also
discarded if the scene, source type, or original model URI changes while the
native copy is running. If native invalidation prevents a completed import from
settling, the bridge durably records the package URI before discard; a failed
discard remains queued in private preferences and is retried on the next scene
store start. The TypeScript workflow also performs best-effort cleanup for stale
or invalid prepared results and for a superseded imported package once no other
Live2D source references it.

## Runtime evidence and Go Live

The iOS and Android adapters track Live2D evidence in a session window.
They exclude snapshots marked stale, repeated or older timestamps,
non-finite or non-positive timestamps, samples more than 10 seconds old,
and samples more than 60 seconds in the future. The window resets on session
end, platform changes, or Live2D source-count changes.

The window can settle on its latest `ready` sample even when the final sample
is `loading`. It requires at least one `ready` sample, only `ready` or
`loading` statuses, zero render failures across accepted samples, and exactly
zero or one pending render on the final sample. SDK mode, availability, Core
version, fingerprint verification, release trust, and renderer backend must
match between the selected and final samples. A render failure or invalid
status keeps the window unsettled until it resets. An empty or unsettled
window cannot establish release proof. Retained release evidence requires
`ready` output, verified release trust, and the exact production backend
(`cubism-native-metal` on iOS or `cubism-native-opengles` on Android).

Place one visible Live2D source above the screen capture layer. Go Live
preflight clears the Live2D readiness warning only when both iOS and Android
have retained eligible passing runs with passing native runtime, applied
composition, and release-trusted model, render, pixel, and pose proof. A
model-package readiness issue keeps the warning active. Private validation
can start with the warning so the operator can collect that evidence.

## Renderer completion criteria

Native Live2D is complete only when all of the following are true:

1. Android renders with the official Cubism Core and Framework into transparent
   premultiplied pixels consumed by both publisher compositor paths.
2. The iOS Broadcast Upload Extension renders with the official Core and a
   supported Native renderer without depending on the host process.
3. Runtime pose parameters, expression buttons, lip sync, blink, physics, and
   package texture loading affect the encoded output.
4. Runtime evidence reports model loaded, pose applied, pixel output produced,
   composited source count, failures, render latency, and backend identity.
5. Platform-visible launch preflight, retained avatar-motion validation,
   the commercial release gate, and its CLI verifier require the release
   evidence described above. Both platforms must supply qualifying proof.
6. Physical iOS and Android private streams prove stable output, memory,
   thermals, reconnect behavior, and visual fidelity on YouTube Live and Twitch.

Physical-device validation and publication approval remain pending. The
licensed Cubism Core binaries and publication approval reference come from
Live2D's licensing and publication process. Repository verification checks the
supplied SDK and release-trust records.
