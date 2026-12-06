# Stream Quality Guidance

Last verified: 2026-07-15

MobileLiveCaster currently sends one H.264 video track and one AAC audio track over RTMP or RTMPS. The in-app platform targets are conservative, single-encode operator defaults for landscape 16:9 or portrait 9:16 output up to 1080p. They are recommendations, not proof that a specific account, device, network, or ingest session will accept the stream.

## Platform Targets

| Platform | Output | App standard tier (24/25/30 fps) | High tier (50/60 fps) | Audio |
| --- | --- | ---: | ---: | ---: |
| YouTube Live | 540p or 720p, landscape or portrait | 4000 kbps | 6000 kbps | 128 kbps |
| YouTube Live | 1080p, landscape or portrait | 10000 kbps | 12000 kbps | 128 kbps |
| Twitch | 540p or 720p, landscape or portrait | 3000 kbps | 4500 kbps | 96 kbps |
| Twitch | 1080p, landscape or portrait | 4500 kbps | 6000 kbps | 96 kbps |

The 540p targets intentionally reuse each platform's 720p guidance as a stability ceiling. Applying a platform target keeps the selected 24/25/30/50/60 fps mode, classifies 24/25/30 as standard frame rate and 50/60 as high frame rate, and maps nonstandard dimensions to 960x540, 1280x720, or 1920x1080 for landscape and 540x960, 720x1280, or 1080x1920 for portrait.

Twitch's published classic matrix explicitly lists 25/30 fps and 50/60 fps. The app also exposes 24 fps for cinematic and custom-ingest workflows, applies the standard-frame-rate bitrate ceiling, and requires device encoder and private-ingest validation rather than presenting 24 fps as a Twitch published preset. Every selectable frame rate uses a two-second keyframe interval. The iOS VideoToolbox preflight and production ReplayKit encoder enforce both the frame-count and elapsed-duration GOP ceilings, so a variable or reduced source cadence cannot stretch the keyframe interval beyond two presentation-time seconds.

## Start Checks

- Twitch video above 6000 kbps produces a readiness warning.
- Twitch AAC audio above 160 kbps blocks start.
- Twitch output whose long edge exceeds 1920 or short edge exceeds 1080 produces a readiness warning.
- Twitch portrait output warns that one classic RTMP track does not enable Twitch Dual Format or Enhanced Broadcasting.
- YouTube output whose long edge exceeds 1920 or short edge exceeds 1080 produces a warning because it is outside this app's physically tested mobile H.264 recommendation matrix, even though YouTube supports higher resolutions with other targets.
- Device encoder capability probes, stable private-ingest evidence, and physical-device validation remain authoritative for commercial release. Android RootEncoder-mode starts additionally require the actual prepared H.264/AAC codec identities to match the current RootEncoder-ordered preflight before publishing.

## Live Changes

- The production iOS and Android publishers can change the video bitrate without ending an active stream.
- Resolution, frame rate, and audio bitrate are encoder-session settings. Changing any of them is retained for the next start and requires stopping and restarting the stream.
- Automatic quality control applies a target during a live stream only when it is a video-bitrate-only reduction. Other safer targets are armed for the next start.
- The selected target and active native encoder output are reported separately; a configured value alone is not treated as proof that the encoder produced that resolution or frame rate.
- Live diagnostics allow ten seconds after start for fresh encoder-output proof. A fresh native runtime whose H.264/AAC probe remains incomplete then fails closed while live. A missing runtime remains visible as a warning, and newly stale telemetry warns before escalating only after it stays beyond the native freshness window for another ten seconds; reconnecting evidence gaps remain warnings.
- An observed resolution mismatch recommends stopping and recreating the encoder. A sustained below-target frame-rate mismatch recommends the highest lower supported cadence that does not exceed the observed output beyond measurement tolerance, including custom settings when no preset matches. Device pressure such as heat, low battery, or memory warnings caps the recommendation at 30 fps. If no supported lower cadence fits, the advisor recommends stopping and reducing scene load or resolution before restarting. Above-target or directionless FPS evidence still recommends recreating the encoder rather than lowering an unrelated quality setting. Every incident is preserved in diagnostic and support-bundle evidence.

## Official Sources

- YouTube Live encoder settings: https://support.google.com/youtube/answer/2853702?hl=en
- YouTube vertical live streams: https://support.google.com/youtube/answer/13822251?hl=en
- Twitch broadcasting guidelines: https://help.twitch.tv/s/article/broadcasting-guidelines?language=en_US
- Twitch Enhanced Broadcasting: https://help.twitch.tv/s/article/multiple-encodes
- Twitch Dual Format Streaming: https://help.twitch.tv/s/article/dual-format-vertical-video

YouTube can surface vertical live streams in its vertical live feed. Twitch Enhanced Broadcasting can negotiate multiple encodes and Dual Format output with higher aggregate bandwidth. MobileLiveCaster does not claim Twitch Enhanced Broadcasting or Dual Format support; its current Twitch portrait target is one classic single-encode RTMP track.
