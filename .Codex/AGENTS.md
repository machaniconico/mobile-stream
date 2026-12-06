# MobileLiveCaster

- App goal: iPhone/Android VTuber live streaming app: a mobile OBS-like studio inspired by PRISM Live Studio.
- Keep this file minimal; put detailed requirements in `.Codex/SPEC.md`.
- Preferred stack: React Native bare app shell plus native iOS Swift and Android Kotlin streaming modules.
- Avoid Expo managed-only assumptions; ReplayKit, Broadcast Upload Extension, MediaProjection, hardware encoders, and background audio require native targets.
- MVP first: RTMP/RTMPS screen streaming with PNGTuber, Live2D, voice lip sync, auto blink, expression buttons, and avatar transform controls.
- Use an OBS-like mental model where practical: scenes, sources, layers, transforms, mixer, profiles, and go-live controls.
- Treat iOS face tracking, VRM, multiple avatars, hand/full-body tracking, OAuth, and comment retrieval as non-MVP.
- Never commit secrets, stream keys, OAuth client secrets, or signing materials.
- Tests: important logic only at first; add device/integration checks for capture and streaming paths.
- Commands: `npm run dev`, `npm run mobile:start`, `npm test`, `npm run typecheck`, `npm run build`, `npm run verify:ui`, `npm run verify:rn`.
- Agent failures log: (empty)

## Codex-First Collaboration

- Codex coordinates intake, verification, and integration. Follow the global model-routing risk gates; use Claude Code for scoped implementation or independent review, never both on the same candidate.
- Use Antigravity (`agy`) for evidence extraction or history analysis as needed. Run read-only handoffs outside the main worktree with only explicitly shared, sanitized input. Do not rely on the CLI plan flag as a write boundary.
- Keep one writer per worktree and at most two delegated jobs total. Before delegating edits, confirm the exact candidate is present in the isolated worktree; a dirty main worktree is not included by branching from HEAD.
- Handoffs include Goal, Context (absolute path and candidate hash), Done when (inputs, expectations, commands), and Do not. No secrets, tool-to-tool redelegation, pushes, or merges from workers.
- The Codex coordinator checks the effective model, command results, review, and candidate hash before integrating. Mark unavailable checks as unverified; do not silently switch model or billing route.
