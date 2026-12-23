import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = "android/app/src/main/java/com/mobilelivecaster/streaming";
const source = (name) => readFileSync(`${root}/${name}`, "utf8");

const runtime = source("LiveCasterModule.kt");
const formats = source("AndroidMediaCodecFormats.kt");
const probe = source("AndroidMediaCodecProbe.kt");
const directStream = source("AndroidMediaCodecDirectStream.kt");
const service = source("MediaProjectionService.kt");

const WIRE_KEYS = ["keyframeIntervalSec", "videoProfile", "bitrateMode", "audioSampleRateHz", "audioChannels"];

/** From the signature up to the next declaration at the same or a shallower indentation. */
function kotlinDeclaration(text, signature) {
  const start = text.indexOf(signature);
  expect(start, signature).toBeGreaterThanOrEqual(0);
  const lineStart = text.lastIndexOf("\n", start) + 1;
  const indent = text.slice(lineStart).match(/^ */)[0].length;
  const next = new RegExp(
    `\\n {0,${indent}}(?:(?:private|internal|public|override|data)\\s+)*(?:fun|class|object)\\s`,
    "g"
  );
  next.lastIndex = start + signature.length;
  const match = next.exec(text);
  return text.slice(start, match ? match.index : text.length);
}

/** Text between a delimiter at or after `from` and its matching closer, delimiters included. */
function balanced(text, from, open, close) {
  const first = text.indexOf(open, from);
  expect(first).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let index = first; index < text.length; index += 1) {
    if (text[index] === open) {
      depth += 1;
    } else if (text[index] === close) {
      depth -= 1;
      if (depth === 0) return text.slice(first, index + 1);
    }
  }
  throw new Error(`unterminated ${open} block`);
}

const occurrences = (text, needle) => text.split(needle).length - 1;

describe("Android native encoder settings wiring", () => {
  it("AW-01 parses encoder settings in the shared profile builder", () => {
    const builder = kotlinDeclaration(runtime, "private fun buildProfile(");
    expect(builder).toContain("AndroidEncoderSettings.parse(quality)");
    expect(builder).toContain("encoderSettings =");
    const declarationStart = runtime.indexOf("data class LiveCasterProfile(");
    expect(declarationStart).toBeGreaterThanOrEqual(0);
    expect(balanced(runtime, declarationStart, "(", ")")).toContain(
      "encoderSettings: AndroidEncoderSettings = AndroidEncoderSettings.DEFAULT"
    );
  });

  it("AW-02 builds MediaCodec formats from the format plan", () => {
    expect(formats).toContain("AndroidEncoderFormatPlan.video(profile)");
    expect(formats).toContain("AndroidEncoderFormatPlan.audio(profile)");
    expect(formats).toContain("MediaFormat.KEY_PROFILE");
    expect(formats).toContain("MediaFormat.KEY_LEVEL");
    expect(formats).toContain("MediaFormat.KEY_MAX_B_FRAMES");
    expect(formats).not.toMatch(
      /setInteger\(\s*MediaFormat\.KEY_I_FRAME_INTERVAL,\s*VIDEO_I_FRAME_INTERVAL_SECONDS\s*\)/
    );
    expect(formats).not.toMatch(
      /setInteger\(\s*MediaFormat\.KEY_BITRATE_MODE,\s*MediaCodecInfo\.EncoderCapabilities\.BITRATE_MODE_CBR\s*\)/
    );
  });

  it("AW-03 sets profile and level only together", () => {
    const createVideo = kotlinDeclaration(formats, "fun createVideo(");
    const guards = [...createVideo.matchAll(/if\s*\([^{}]*!=\s*null[^{}]*\)\s*\{|\?\.(?:let|also|run)\s*\{/g)];
    const guarded = guards.map((guard) => balanced(createVideo, guard.index + guard[0].length - 1, "{", "}"));
    expect(
      guarded.some((block) => block.includes("MediaFormat.KEY_PROFILE") && block.includes("MediaFormat.KEY_LEVEL"))
    ).toBe(true);
    expect(occurrences(createVideo, "MediaFormat.KEY_PROFILE")).toBe(1);
    expect(occurrences(createVideo, "MediaFormat.KEY_LEVEL")).toBe(1);
  });

  it("AW-04 rejects RootEncoder advanced settings before touching codecs", () => {
    const start = probe.indexOf("fun inspect(");
    const end = probe.indexOf("private fun createVideoProbeEncoder(");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const inspection = probe.slice(start, end);
    const gate = inspection.indexOf("AndroidRootEncoderEncoderSettingsPolicy.unsupportedSettings(");
    expect(gate).toBeGreaterThanOrEqual(0);
    expect(inspection.indexOf("createVideoProbeEncoder(")).toBeGreaterThan(gate);
    expect(probe).toContain('"encoder-settings-unsupported"');
  });

  it("AW-05 verifies bitrate mode, profile level, and SPS profile in the probe", () => {
    expect(probe).toContain("BITRATE_MODE_VBR");
    expect(probe).toContain("AndroidAvcLevelPolicy.supports(");
    expect(probe).toContain("AndroidAvcSpsInspector.profileName(");
    expect(probe).toContain('"video-profile-mismatch"');
    expect(probe).toContain('"audio-capture-format"');
  });

  it("AW-06 probes audio with the requested format", () => {
    for (const block of [
      kotlinDeclaration(probe, "private fun inspectAudio("),
      kotlinDeclaration(probe, "fun encodeSilentAudio(")
    ]) {
      expect(block).not.toMatch(/\bAUDIO_SAMPLE_RATE\b/);
      expect(block).not.toMatch(/\bAUDIO_CHANNEL_COUNT\b/);
    }
  });

  it("AW-07 binds cached evidence to encoder settings", () => {
    expect(kotlinDeclaration(probe, "fun isRecentPassing(")).toContain(
      "result.encoderSettings == profile.encoderSettings"
    );
  });

  it("AW-08 reports applied encoder settings only on success", () => {
    expect(runtime).toContain('"appliedEncoderSettings"');
    for (const key of WIRE_KEYS) {
      expect(runtime).toContain(`"${key}"`);
    }
  });

  it("AW-09 derives the direct audio pipeline from the profile", () => {
    expect(directStream).toContain("AndroidAudioPipelineFormat.from(");
    expect(directStream).toContain("Pcm16AudioMixer.downmixStereoToMono(");
    expect(directStream).not.toContain("private const val AUDIO_SAMPLE_RATE = 44_100");
    expect(directStream).not.toContain("AUDIO_OUTPUT_STEREO = true");
    expect(directStream).not.toContain("I_FRAME_INTERVAL_SECONDS = 2");
    expect(directStream).toContain("isStereo = true");
  });

  it("AW-10 downmixes once after broadcast processing", () => {
    const queueAudioInput = kotlinDeclaration(directStream, "fun queueAudioInput(");
    expect(occurrences(queueAudioInput, "downmixStereoToMono(")).toBe(1);
    const downmix = queueAudioInput.indexOf("downmixStereoToMono(");
    const processing = queueAudioInput.indexOf("processForBroadcast(");
    expect(processing).toBeGreaterThanOrEqual(0);
    expect(downmix).toBeGreaterThan(processing);
    expect(queueAudioInput.indexOf("queueInputBuffer(")).toBeGreaterThan(downmix);
  });

  it("AW-11 configures the publisher with the resolved audio format", () => {
    expect(directStream).not.toContain(
      "publisher.configure(currentProfile, sps, pps, AUDIO_SAMPLE_RATE, AUDIO_OUTPUT_STEREO)"
    );
    expect(occurrences(directStream, "publisher.configure(")).toBe(1);
  });

  it("AW-12 guards the RootEncoder start path", () => {
    const guard = service.indexOf("AndroidRootEncoderEncoderSettingsPolicy.requireSupported(");
    expect(guard).toBeGreaterThanOrEqual(0);
    expect(service.indexOf("GenericStream(")).toBeGreaterThan(guard);
    expect(service).toContain("GENERIC_AUDIO_SAMPLE_RATE = 44_100");
    expect(service).toContain("isStereo = true");
  });

  it("AW-13 keeps the pinned probe contract signatures", () => {
    expect(probe).toContain("fun requiresCbr(selectionMode: AndroidMediaCodecProbeSelectionMode): Boolean");
    expect(probe).toContain("AndroidMediaCodecProbeVideoContract.requiresCbr(selectionMode)");
  });

  it("AW-14 routes every inspection result through the failure evidence helper", () => {
    const start = probe.indexOf("fun inspect(");
    const end = probe.indexOf("private fun inspectCodecs(");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const inspection = probe.slice(start, end);
    expect(inspection).toContain("AndroidEncoderFailureEvidence.withCheckedVideoFormat(profile,");
    expect(inspection).not.toContain("return AndroidEncoderCompatibilityResult(");
    expect(inspection).not.toMatch(/return result[ \t]*\r?$/m);
  });
});
