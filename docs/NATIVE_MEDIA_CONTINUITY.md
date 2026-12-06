# Native Media Continuity

MobileLiveCaster monitors whether the native RTMP publisher continues sending video and audio after it reaches the published state. This catches a frozen encoder or publisher path that can otherwise look connected at the transport level.

## Runtime contract

The `continuity` runtime payload reports:

- current status: `inactive`, `warming-up`, `healthy`, `video-stalled`, `audio-stalled`, `both-stalled`, or `unknown`
- independent video/audio stalled flags and current stall durations
- epoch-millisecond timestamps for the last observed counter advancement
- retained video/audio incident counts and longest observed stall durations
- the active stall threshold, currently 5,000 milliseconds

iOS observes ReplayKit publisher video/audio message counters. Android observes sent-frame counters from the direct MediaCodec publisher or RootEncoder publisher. Only timestamps and counters cross the native bridge; media payloads are not retained.

The iOS publisher also exposes an `encoderFailurePolicy` payload with independent consecutive VideoToolbox and AudioToolbox failure counts, terminal decision count/issued state, the last failed medium, and a bounded redacted reason. It contains operational metadata only and does not retain encoded or raw media.

## State policy

- iOS and Android publishers own automatic reconnect and stop decisions. The app observes native recovery and allows operator commands. The browser rehearsal engine uses the app-side recovery scheduler.

- Monitoring becomes active only while the session is live and the RTMP publisher state is `published`.
- Prepare, pause, reconnect, and stopped states reset the current baseline without erasing retained incident history.
- The first published sample starts a new warm-up baseline, so a slow connection does not create an immediate false stall.
- Per-publish counters isolate reconnect generations. Only a strictly increasing positive counter is forward activity within the current generation; unchanged values, `0 -> 0`, and counter rollback do not reset warm-up or stall time. Counter reset is accepted when monitoring transitions from inactive to active and establishes a new publish baseline without creating an incident.
- Each required video and audio track receives 5,000 milliseconds of warm-up from that baseline. A track that has not started by exactly 5,000 milliseconds enters its channel-specific stalled state, increments the incident count once, grows the maximum duration, and participates in the same reconnect/failure policy as a track that stalls later.
- If a missing track's first positive counter is observed after the warm-up timeout, the tracker retains the startup-timeout incident and pre-recovery maximum duration before clearing the current stalled flag. Recovered incident and maximum-duration evidence remain retained for the session.
- Any required channel that does not advance for five seconds enters its channel-specific stalled state. The incident count increments once per transition and the maximum duration grows until recovery.
- A one-second native heartbeat samples publisher counters independently of media/FPS/bitrate callbacks, so a fully wedged publisher still advances the watchdog clock.
- A video-only, audio-only, or combined stall sustained for ten seconds requests one native RTMP reconnect for that incident. Both channels share a three-attempt recovery budget, combined stalls use the longest active duration in recovery evidence, and 30 continuously healthy seconds restore the budget.
- If another media stall occurs after all three reconnect attempts, the native session fails closed instead of remaining connected with frozen video or silent audio.
- iOS encoder errors are evaluated before continuity recovery. Terminal encoder configuration/session errors stop immediately; three consecutive transient failures for the same medium stop fail-closed. A successful submission is insufficient to clear the counter: only a real encoded output callback resets that medium, and video success never resets audio failure history or vice versa.
- Android treats app/game playback capture as mandatory whenever its effective mixer volume is non-zero. RootEncoder rejects such a profile before capture consent. Direct MediaCodec rejects unavailable capture or an unsafe live unmute, waits for an active playback-delivery generation before publisher configuration and again before RTMP connect, and gates every video send on the current generation. Each queued AAC input binds a PCM PTS interval to the capture requirement/generation; a 1024-sample output frame is admitted only when its full time range has gap-free coverage from one matching current generation. Missing, bounded-queue-evicted, mixed-generation, or stale metadata drops the output. A recovery transition immediately closes media admission. Reconnect requires an admission token, defers without consuming transport retry budget while capture recovers, clears pending AAC admission records before starting a new transport generation, and keeps all media blocked until the RTMP success callback revalidates that token. Terminal capture failure invalidates the publisher lifecycle generation before queued service teardown and stops the session. Explicitly muted app audio remains a supported mic/video-only profile.
- The iOS RTMP transport has a separate five-consecutive-failure policy with 1.5/3/6/12/15-second backoff. Each acknowledged `NetStream.Publish.Start` resets only that consecutive transport budget; cumulative reconnect telemetry remains monotonic for session evidence, and stopping the extension disables delayed transport retries.
- Existing native runtime freshness checks remain responsible for detecting the native service or ReplayKit extension itself becoming unavailable.
- Android starts a native 45-second initial RTMP connection deadline when a MediaProjection session is attached. The deadline spans publisher preparation and initial retries, and is canceled after confirmed connection or teardown. Expiry uses the ordinary failure path to release capture resources, including when the app-side confirmation timer cannot run.
- The iOS ReplayKit extension checks a 45-second initial RTMP publish deadline on its native heartbeat, including during network waits and ReplayKit pauses. The first server publish acknowledgement satisfies the deadline for the session. If it never arrives, the extension records the failure and shuts down the publisher.
- A short iOS network interruption can cancel the transport before the publisher queue observes the offline update. The queue preserves that offline transition when there is no replacement connection, so the following online update can schedule recovery.
- Android direct publishing gives required app/game audio up to 20 seconds from the first reconnect deferral to recover while reconnect checks can run. The next check uses the earlier of the regular backoff and the audio deadline. Audio deferrals preserve the transport retry budget, and a reconnect check that still finds capture unavailable at the deadline stops the session with an audio-specific error. During a network outage the existing network wait takes precedence, and audio admission is checked again when the network returns.

## Commercial evidence

Current stalls, recovered stall incidents, missing continuity telemetry, and encoder failure-policy evidence produce operator warnings or failures and make retained native runtime evidence non-passing. Completed sessions and physical validation runs preserve continuity evidence, while current Web and React Native diagnostics and support bundles show the encoder counters, terminal decision, last failed medium, and sanitized reason alongside stall totals and maximum durations.

Production approval still requires private RTMPS tests on physical iOS and Android devices. Verify uninterrupted motion and audio at the destination dashboard, then exercise a controlled reconnect to confirm that publish transitions re-baseline without a false incident.
