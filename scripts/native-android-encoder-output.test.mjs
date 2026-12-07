import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const probe = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidMediaCodecProbe.kt",
  "utf8"
);
const preflightEvidence = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidEncoderVideoOutputEvidence.kt",
  "utf8"
);
const probeDriver = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidEncoderVideoProbeDriver.kt",
  "utf8"
);
const directStream = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidMediaCodecDirectStream.kt",
  "utf8"
);
const inputSurface = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidMediaCodecInputSurface.kt",
  "utf8"
);
const sceneCompositor = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidSceneCompositor.kt",
  "utf8"
);
const formats = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidMediaCodecFormats.kt",
  "utf8"
);
const runtime = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterModule.kt",
  "utf8"
);
const service = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/MediaProjectionService.kt",
  "utf8"
);
const module = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterModule.kt",
  "utf8"
);
const nativeModule = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterNativeModule.kt",
  "utf8"
);

describe("Android native encoder output-format evidence", () => {
  it("uses publisher-specific codec selection and formats for encoded-output preflight", () => {
    expect(probe).toContain("videoCapabilities.isSizeSupported(profile.width, profile.height)");
    expect(probe).toContain("videoCapabilities.areSizeAndRateSupported(");
    expect(probe).toContain(
      "videoCapabilities.areSizeAndRateSupported(profile.width, profile.height, profile.fps.toDouble())"
    );
    expect(formats).toContain("fun createVideo(profile: LiveCasterProfile): MediaFormat");
    expect(formats).toContain("fun createAudio(");
    expect(formats).toContain("MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR");
    expect(probe).toContain("MediaCodec.createEncoderByType(VIDEO_MIME)");
    expect(probe).toContain("MediaCodec.createEncoderByType(AUDIO_MIME)");
    expect(probe).toContain("AndroidMediaCodecFormats.createVideo(profile)");
    expect(probe).toContain("AndroidMediaCodecFormats.createAudio(profile)");
    expect(directStream).toContain("AndroidMediaCodecFormats.createVideo(currentProfile)");
    expect(directStream).toContain("AndroidMediaCodecFormats.createAudio(currentProfile, outputAudioChunkSizeBytes())");
    expect(probe).toContain("surface.withMediaCodecHardwareCanvas");
    expect(directStream).toContain("surface.withMediaCodecHardwareCanvas");
    expect(inputSurface).toContain("lockHardwareCanvas()");
    expect(inputSurface).toContain("canvas.isHardwareAccelerated");
    expect(inputSurface).toContain("DRAW_VERTICES_MIN_API = 29");
    expect(sceneCompositor).toContain(
      "AndroidMediaCodecHardwareCanvasPolicy.supportsDrawVertices(Build.VERSION.SDK_INT)"
    );
    expect(probe).not.toContain("lockCanvas(");
    expect(directStream).not.toContain("lockCanvas(");
    expect(inputSurface).not.toContain("lockCanvas(");
    const renderCompositeFrame = directStream.slice(
      directStream.indexOf("private fun renderCompositeFrame("),
      directStream.indexOf("private fun drainVideoEncoderOutput("),
    );
    expect(renderCompositeFrame).toContain("} ?: return false");
    expect(renderCompositeFrame.indexOf("val compositionFrame = synchronized(compositionLock)")).toBeLessThan(
      renderCompositeFrame.indexOf("surface.withMediaCodecHardwareCanvas"),
    );
    expect(probe).toContain("codec.signalEndOfInputStream()");
    expect(probe).toContain("encodeSilentAudio(codec)");
    expect(probe).toContain("inspectAudioWhileVideoEncoderIsActive()");
    expect(probe).toContain("videoEncodedOutputCount = video.outputCount");
    expect(probe).toContain("audioEncodedOutputCount = audio.outputCount");
    expect(directStream).toContain("return createConfiguredEncoder(VIDEO_MIME, format)");
    expect(directStream).toContain("return createConfiguredEncoder(AUDIO_MIME, format)");
    expect(directStream).toContain("private fun createConfiguredEncoder(mime: String, format: MediaFormat): MediaCodec");
    expect(directStream).toContain("encoder.release()");
    expect(directStream).toContain("error.addSuppressed(cleanupError)");
    expect(service).toContain("val encoderPreflight = AndroidMediaCodecProbe.inspect(streamProfile)");
    expect(service).not.toContain("encoderProbe = encoderPreflight");
    expect(service).not.toContain("encoderProbe = NativeRuntimeEncoderProbe(");
  });

  it("wires production probe branches to the direct and RootEncoder 2_5_4 contracts", () => {
    const inspectVideo = probe.slice(
      probe.indexOf("private fun inspectVideo("),
      probe.indexOf("private fun inspectAudio("),
    );
    const inspectAudio = probe.slice(
      probe.indexOf("private fun inspectAudio("),
      probe.indexOf("private fun createVideoProbeEncoder("),
    );
    const createVideoEncoder = probe.slice(
      probe.indexOf("private fun createVideoProbeEncoder("),
      probe.indexOf("private fun createAudioProbeEncoder("),
    );
    const createAudioEncoder = probe.slice(
      probe.indexOf("private fun createAudioProbeEncoder("),
      probe.indexOf("private fun createAudioProbeFormat("),
    );
    const createAudioFormat = probe.slice(
      probe.indexOf("private fun createAudioProbeFormat("),
      probe.indexOf("private fun createVideoProbeFormat("),
    );
    const createVideoFormat = probe.slice(
      probe.indexOf("private fun createVideoProbeFormat("),
      probe.indexOf("private fun drainVideoOutput("),
    );

    expect(inspectVideo).toContain(
      "val selectionMode = resolveAndroidMediaCodecProbeSelectionMode(profile.androidPublisherMode)",
    );
    expect(inspectVideo).toContain("codec = createVideoProbeEncoder(selectionMode)");
    expect(inspectVideo).toContain("AndroidMediaCodecProbeVideoContract.requiresCbr(selectionMode)");
    expect(inspectVideo).toContain("createVideoProbeFormat(profile, selectionMode, cbrSupported)");
    expect(inspectAudio).toContain(
      "val selectionMode = resolveAndroidMediaCodecProbeSelectionMode(profile.androidPublisherMode)",
    );
    expect(inspectAudio).toContain("codec = createAudioProbeEncoder(selectionMode)");
    expect(inspectAudio).toContain("createAudioProbeFormat(profile, selectionMode)");

    expect(createVideoEncoder).toMatch(
      /PLATFORM_DEFAULT\s*->\s*MediaCodec\.createEncoderByType\(VIDEO_MIME\)/,
    );
    expect(createVideoEncoder).toContain("CodecUtil.getAllEncoders(VIDEO_MIME, true, true)");
    expect(createVideoEncoder).toContain("AndroidRootEncoderDefaultCodecPolicy.selectVideo(candidates)");
    expect(createVideoEncoder).toContain("MediaCodec.createByCodecName(selected.name)");
    expect(createVideoEncoder.match(/MediaCodec\.createEncoderByType\(VIDEO_MIME\)/g)).toHaveLength(1);

    expect(createAudioEncoder).toMatch(
      /PLATFORM_DEFAULT\s*->\s*MediaCodec\.createEncoderByType\(AUDIO_MIME\)/,
    );
    expect(createAudioEncoder).toContain("CodecUtil.getAllEncoders(AUDIO_MIME, true)");
    expect(createAudioEncoder).toContain("AndroidRootEncoderDefaultCodecPolicy.selectAudio(candidates)");
    expect(createAudioEncoder).toContain("MediaCodec.createByCodecName(selected.name)");
    expect(createAudioEncoder.match(/MediaCodec\.createEncoderByType\(AUDIO_MIME\)/g)).toHaveLength(1);

    expect(createAudioFormat).toMatch(
      /PLATFORM_DEFAULT\s*->\s*AndroidMediaCodecFormats\.createAudio\(profile\)/,
    );
    expect(createAudioFormat).toContain(
      "AndroidMediaCodecFormats.createAudio(profile, ROOT_ENCODER_AUDIO_INPUT_SIZE_BYTES)",
    );
    expect(probe).toContain("ROOT_ENCODER_AUDIO_INPUT_SIZE_BYTES = 8_192");

    expect(createVideoFormat).toMatch(
      /PLATFORM_DEFAULT\s*->\s*AndroidMediaCodecFormats\.createVideo\(profile\)/,
    );
    expect(createVideoFormat).toContain("createRootEncoderVideoFormat(profile, cbrSupported)");
    expect(createVideoFormat).toContain("setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 0)");
    expect(createVideoFormat).toContain("if (includeCbrBitrateMode)");
    expect(createVideoFormat).toContain("setInteger(MediaFormat.KEY_BITRATE_MODE");
    expect(probe).not.toContain("same MediaCodec formats used by the live stream");
    expect(probe).toContain("publisher codec-selection policy and \" +");
    expect(probe).toContain("requested profile compatibility.");
  });

  it("certifies only negotiated preflight output and rejects requested-profile echoes", () => {
    expect(probe).toContain("outputIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED");
    expect(probe).toContain("outputIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> observeVideoOutputFormat(codec)");
    expect(probe).toContain("AndroidEncoderVideoProbeDriver.run(object : AndroidEncoderVideoProbePort");
    expect(probe).toContain("val outputFormat = codec.outputFormat");
    const observeFormat = probe.slice(
      probe.indexOf("private fun observeVideoOutputFormat("),
      probe.indexOf("private fun MediaFormat.positiveInt(")
    );
    expect(observeFormat).toContain("return AndroidEncoderVideoProbeOutput.FormatChanged(");
    expect(observeFormat).not.toMatch(/catch\s*\(|runCatching|TryAgainLater/);
    expect(probe).not.toContain("if (!observation.hasCompleteFormat)");
    expect(probeDriver).toContain("formatObserved = true");
    expect(probe).toContain("width = outputFormat.positiveInt(MediaFormat.KEY_WIDTH)");
    expect(probe).toContain("height = outputFormat.positiveInt(MediaFormat.KEY_HEIGHT)");
    expect(probe).toContain(
      "frameRate = outputFormat.positiveDouble(MediaFormat.KEY_FRAME_RATE)"
    );
    expect(probeDriver).toContain("observation.recordEncodedOutput(output.presentationTimeUs)");
    expect(probeDriver).toContain("output.sizeBytes > 0 && !output.codecConfig");
    expect(probe).toContain("codecConfig = info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0");
    expect(probe).toContain("videoOutputObservationVerified = outputEvaluation.passed");
    expect(probe).toContain("result.videoOutputObservationVerified &&");
    expect(probe).toContain("videoWidth = video.videoOutputObservation.width");
    expect(probe).toContain("videoHeight = video.videoOutputObservation.height");
    expect(probe).toContain(
      "videoFps = video.videoOutputObservation.nominalFrameRateForProbe(profile.fps)"
    );
    expect(probe).not.toContain("videoWidth = profile.width");
    expect(probe).not.toContain("videoHeight = profile.height");
    expect(probe).not.toContain("videoFps = profile.fps");
    expect(probe).not.toContain("videoMeasuredFps =");
    expect(preflightEvidence).toContain(
      "AndroidEncoderFrameRatePolicy.matches(target.nominalFrameRate, observation.nominalFrameRate)"
    );
    expect(preflightEvidence).toContain("observation.encodedOutputCount <= 0L");
    expect(preflightEvidence).toContain('stage = "video-output-format-unobserved"');
    expect(preflightEvidence).toContain('stage = "video-output-frame-rate-missing"');
    expect(preflightEvidence).toContain('stage = "video-output-frame-rate-mismatch"');
    expect(preflightEvidence).toContain('failureKind = "temporarily-unavailable"');
    expect(preflightEvidence).toContain('failureKind = "unsupported"');
    expect(probe).toContain("outputEvaluation.failureKind");
    expect(preflightEvidence).not.toContain("import android.");
  });

  it("reads video and audio formats from the active streaming codec instances", () => {
    expect(directStream).toContain("outputIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED");
    expect(directStream).toContain("val outputFormat = encoder.outputFormat");
    expect(directStream).toContain("recordVideoOutputFormat(encoder, outputFormat)");
    expect(directStream).toContain("recordAudioOutputFormat(encoder, encoder.outputFormat)");
    expect(directStream).toContain("width = outputFormat.positiveInt(MediaFormat.KEY_WIDTH)");
    expect(directStream).toContain("height = outputFormat.positiveInt(MediaFormat.KEY_HEIGHT)");
    expect(directStream).toContain("fps = outputFormat.positiveDouble(MediaFormat.KEY_FRAME_RATE)");
    expect(directStream).toContain("sampleRate = outputFormat.positiveInt(MediaFormat.KEY_SAMPLE_RATE)");
    expect(directStream).toContain("channelCount = outputFormat.positiveInt(MediaFormat.KEY_CHANNEL_COUNT)");
    expect(directStream).not.toContain("videoWidth = currentProfile.width");
    expect(directStream).not.toContain("videoHeight = currentProfile.height");
    expect(directStream).not.toContain("videoFps = currentProfile.fps");
  });

  it("preserves fractional output fps through broadcast-tolerant proof", () => {
    expect(directStream).toContain("private var videoFps = 0.0");
    expect(directStream).toContain("getFloat(key).toDouble()");
    expect(preflightEvidence).toContain("MIN_ABSOLUTE_TOLERANCE_FPS = 0.75");
    expect(preflightEvidence).toContain("RELATIVE_TOLERANCE_RATIO = 0.03");
    expect(directStream).toContain(
      "AndroidEncoderFrameRatePolicy.matches(requestedVideoFps, videoFps)"
    );
    expect(preflightEvidence).toContain(
      "AndroidEncoderFrameRatePolicy.matches(target.nominalFrameRate, observation.nominalFrameRate)"
    );
    expect(directStream).not.toContain("videoFps == requestedVideoFps.toDouble()");
    expect(directStream).toContain("videoFps = videoFps.roundToInt()");
  });

  it("requires configure, start, output format, and encoded output from each same codec", () => {
    expect(directStream).toContain("recordVideoConfigured(encoder, codecName(encoder))");
    expect(directStream).toContain("recordVideoStarted(encoder)");
    expect(directStream).toContain("recordAudioConfigured(activeAudioEncoder, codecName(activeAudioEncoder))");
    expect(directStream).toContain("recordAudioStarted(activeAudioEncoder)");
    expect(directStream).toContain(
      "encoderProbeState.recordVideoEncodedOutput(encoder, info.presentationTimeUs)"
    );
    expect(directStream).toContain("encoderProbeState.recordAudioEncodedOutput(encoder)");
    expect(directStream).toContain("videoCodecIdentity !== codecIdentity");
    expect(directStream).toContain("audioCodecIdentity !== codecIdentity");
    expect(directStream).toContain("videoEncodedOutputCount > 0L");
    expect(directStream).toContain("audioEncodedOutputCount > 0L");
    expect(directStream).toContain("val activeEncoderInstancesVerified =");
    expect(directStream).toContain("!activeEncoderIdentityMismatch");
    expect(directStream).toContain("activeEncoderInstancesVerified &&");
    expect(directStream).toContain("activeEncoderIdentityMismatch = true");
    expect(directStream).toContain("publisherConfigured &&");
    expect(directStream).toContain('passed -> "pass"');
    expect(runtime).toContain('putBoolean("activeEncoderInstancesVerified", activeEncoderInstancesVerified)');
    expect(runtime).toContain('putDouble("videoEncodedOutputCount", videoEncodedOutputCount.toDouble())');
    expect(runtime).toContain('putDouble("audioEncodedOutputCount", audioEncodedOutputCount.toDouble())');
    expect(runtime).toContain('putBoolean("videoConfigured", videoConfigured)');
    expect(runtime).toContain('putBoolean("audioConfigured", audioConfigured)');
    expect(runtime).toContain('putInt("videoWidth", videoWidth)');
    expect(runtime).toContain('putInt("videoHeight", videoHeight)');
    expect(runtime).toContain('putInt("videoFps", videoFps)');
    expect(runtime).toContain('putDouble("videoMeasuredFps", videoMeasuredFps)');
    expect(runtime).toContain(
      'putInt("videoMeasuredFrameIntervalSampleCount", videoMeasuredFrameIntervalSampleCount)'
    );
  });

  it("exports a stopped current probe and retains the last passing active probe for the session", () => {
    const encoderProbeAssignments = service.match(/encoderProbe\s*=/g) ?? [];
    const genericRuntimeUpdate = service.slice(
      service.indexOf("private fun updateNativeRuntimeFromStream("),
      service.indexOf("private fun stopStreamAfterFailure(")
    );
    const activeProbeCapture = service.indexOf("val activeEncoderProbe = try {");
    const directStreamStop = service.indexOf("directStream.stop {", activeProbeCapture);
    const stoppedProbeWrite = service.indexOf(
      "encoderProbe = finalSnapshot.encoderProbe",
      directStreamStop
    );

    expect(encoderProbeAssignments).toHaveLength(3);
    expect(service).toContain("encoderProbe = snapshot?.encoderProbe");
    expect(service).toContain("encoderProbe = finalSnapshot.encoderProbe");
    expect(service).toContain("encoderProbe = activeEncoderProbe");
    expect(service).toContain('lastActiveEncoderProbe = activeEncoderProbe?.takeIf { it.status == "pass" }');
    expect(activeProbeCapture).toBeGreaterThanOrEqual(0);
    expect(activeProbeCapture).toBeLessThan(directStreamStop);
    expect(directStreamStop).toBeLessThan(stoppedProbeWrite);
    expect(genericRuntimeUpdate).not.toContain("encoderProbe =");
    expect(directStream).toContain("encoderProbeState.recordStopped()");
    expect(directStream).toContain("resolvedError.isNotBlank() ||");
    expect(directStream).toContain("stopped ||");
    expect(directStream).toContain("definitiveFormatFailure ||");
    expect(directStream).toContain("publisherVideoBackend == AndroidMediaCodecRtmpPublisher.VIDEO_BACKEND");
    expect(directStream).toContain("publisherAudioBackend == AndroidMediaCodecRtmpPublisher.AUDIO_BACKEND");
    expect(runtime).toContain('encoderProbe?.let { putMap("encoderProbe", it.asWritableMap()) }');
    expect(runtime).toContain(
      'lastActiveEncoderProbe?.let { putMap("lastActiveEncoderProbe", it.asWritableMap()) }'
    );
    expect(runtime).toContain("lastActiveEncoderProbe = lastActiveEncoderProbe ?: current?.lastActiveEncoderProbe");
    expect(runtime).toContain("lastActiveEncoderProbe = current.lastActiveEncoderProbe");
  });

  it("fail-closes stream preparation and re-probe on a failing encoder predicate", () => {
    expect(probe).toContain("data class AndroidEncoderCompatibilityResult(");
    expect(probe).toContain("fun isPassing(result: AndroidEncoderCompatibilityResult): Boolean =");
    expect(probe).toContain('result.status == "pass" &&');
    expect(probe).toContain("result.probe.activeEncoderInstancesVerified &&");
    expect(probe).toContain("result.videoOutputObservationVerified &&");
    expect(probe).toContain("result.probe.videoEncodedOutputCount > 0");
    expect(probe).toContain("result.probe.audioEncodedOutputCount > 0");
    expect(probe).toContain("fun requirePassing(result: AndroidEncoderCompatibilityResult)");
    expect(probe).toContain("fun requireRecentPassing(profile: LiveCasterProfile)");
    expect(probe).toContain("fun isRecentPassing(");
    expect(probe).toContain("cachedPassingResult = result.takeIf(::isPassing)");
    expect(probe).toContain("fun clearCachedPassingResult()");
    expect(probe).toContain("result.probe.videoWidth == profile.width");
    expect(probe).toContain("result.probe.videoHeight == profile.height");
    expect(probe).toContain("result.probe.videoFps == profile.fps");
    expect(probe).toContain("result.videoBitrateKbps == profile.videoBitrate / 1_000");
    expect(probe).toContain("result.audioBitrateKbps == profile.audioBitrate / 1_000");
    expect(probe).toContain("nowMillis - checkedAt <= PREFLIGHT_EVIDENCE_LIFETIME_MILLIS");
    expect(probe).toContain("class AndroidEncoderPreflightFailedException : IllegalStateException(");
    expect(probe).toContain("codecInfo.isHardwareAccelerated");
    expect(probe).toContain("codecInfo.isSoftwareOnly");
    expect(probe).not.toContain("MediaCodecList(");
    expect(probe).toContain("resolveAndroidMediaCodecProbeSelectionMode(profile.androidPublisherMode)");
    expect(probe).toContain("CodecUtil.getAllEncoders(VIDEO_MIME, true, true)");
    expect(probe).toContain("CodecUtil.getAllEncoders(AUDIO_MIME, true)");
    expect(probe.match(/MediaCodec\.createByCodecName\(selected\.name\)/g)).toHaveLength(2);
    expect(probe).toContain("MediaCodec.createEncoderByType(VIDEO_MIME)");
    expect(probe).toContain("MediaCodec.createEncoderByType(AUDIO_MIME)");
    expect(probe).toContain("cleanupCodecProbe(surface, codec, started)");
    expect(probe).toContain("failure?.addSuppressed(cleanupFailure)");
    expect(probe).toContain("if (surface != null) attempt(surface::release)");
    expect(probe).toContain("if (codec != null) attempt(codec::release)");
    expect(probe).toContain('"profile=${profileLevel.profile},level=${profileLevel.level}"');
    expect(module).toContain('putBoolean("videoHardwareAccelerated", it)');
    expect(module).toContain('putArray("videoProfileLevels", videoProfileLevels.toWritableArray())');
    expect(module).toContain('putInt("schemaVersion", 1)');
    expect(module).toContain('putString("evidenceKind", "compatibility-preflight")');
    expect(module).toContain('putString("failureKind", failureKind)');
    expect(module).toContain('putString("failedStage", failureStage)');
    expect(module).not.toContain('putString("failedStage", "")');
    expect(module).toContain('putInt("videoBitrateKbps", videoBitrateKbps)');
    expect(module).toContain('putInt("audioBitrateKbps", audioBitrateKbps)');

    const sessionIndex = module.indexOf("object LiveCasterSession");
    const prepareIndex = module.indexOf("fun prepare(", sessionIndex);
    const cancelIndex = module.indexOf("fun cancelPreparation(preparationId: String): Boolean", prepareIndex);
    const prepareBody = module.slice(prepareIndex, cancelIndex);
    const gateIndex = module.indexOf("AndroidMediaCodecProbe.requireRecentPassing(parsedProfile)", prepareIndex);
    const commitIndex = module.indexOf("profile = parsedProfile", gateIndex);
    expect(prepareIndex).toBeGreaterThanOrEqual(0);
    expect(gateIndex).toBeGreaterThan(prepareIndex);
    expect(commitIndex).toBeGreaterThan(gateIndex);
    expect(prepareBody).not.toContain("AndroidMediaCodecProbe.inspect(");

    const reProbeIndex = service.indexOf("val encoderPreflight = AndroidMediaCodecProbe.inspect(streamProfile)");
    const reProbeGateIndex = service.indexOf("AndroidMediaCodecProbe.requirePassing(encoderPreflight)", reProbeIndex);
    const getProjectionIndex = service.indexOf("mediaProjectionManager.getMediaProjection(", reProbeIndex);
    expect(reProbeIndex).toBeGreaterThanOrEqual(0);
    expect(reProbeGateIndex).toBeGreaterThan(reProbeIndex);
    expect(getProjectionIndex).toBeGreaterThan(reProbeGateIndex);
  });

  it("exposes fail-safe preparation cancellation without clearing an active stream", () => {
    expect(nativeModule).toContain("fun cancelPrepare(preparationId: String, promise: Promise)");
    expect(nativeModule).toContain("LiveCasterSession.cancelPreparation(normalizedPreparationId)");
    expect(nativeModule).toContain("Executors.newSingleThreadExecutor");
    expect(nativeModule).toContain("cancelled.set(true)");
    expect(nativeModule).toContain("future?.cancel(true)");
    expect(nativeModule).toContain("private val settled = AtomicBoolean(false)");
    expect(nativeModule).toContain("settled.compareAndSet(false, true)");
    expect(nativeModule).toContain('previousWork.cancel("prepare_replaced"');
    expect(nativeModule).toContain('work.reject("prepare_cancelled"');
    expect(nativeModule).toContain("latestPreparationId.compareAndSet(normalizedPreparationId, null)");
    const nativeCancelIndex = nativeModule.indexOf("fun cancelPrepare(preparationId: String, promise: Promise)");
    const nativeCancelBody = nativeModule.slice(nativeCancelIndex, nativeModule.indexOf("fun ensurePermissions", nativeCancelIndex));
    expect(nativeCancelBody).not.toContain("cancelPendingCaptureRequest(");
    expect(module).toContain("fun cancelPreparation(preparationId: String): Boolean");
    expect(module).toContain("requestedPreparationId == currentPreparationId");
    expect(module).toContain("status != LiveCasterStatus.Live");
    expect(module).toContain("throwIfPreparationCancelled(isCancelled)");
    expect(module).toContain("currentPreparationId = preparationId");
    expect(module).toContain("preparationGeneration = if (preparationGeneration == Long.MAX_VALUE)");
    expect(module).toContain('renderGraphJson = "[]"');
    expect(module).toContain("profile = null");
    expect(module).toContain("status = LiveCasterStatus.Idle");
  });

  it("exposes a manual inspectEncoder bridge that works without a destination", () => {
    expect(nativeModule).toContain("fun inspectEncoder(profileJson: String, promise: Promise)");
    expect(nativeModule).toContain("LiveCasterSession.parseProfileForInspection(profileJson)");
    expect(nativeModule).toContain("AndroidMediaCodecProbe.inspect(profile).asWritableMap()");
    expect(nativeModule).toContain('"encoder_inspection_failed",');
    expect(nativeModule).toContain('"Encoder inspection requires a valid stream quality profile."');
    expect(nativeModule).not.toContain('promise.reject("encoder_inspection_failed", error)');
    expect(nativeModule).toContain("AndroidMediaCodecProbe.clearCachedPassingResult()");

    expect(module).toContain("internal fun parseProfileForInspection(profileJson: String): LiveCasterProfile");
    const inspectionParserIndex = module.indexOf("internal fun parseProfileForInspection(profileJson: String): LiveCasterProfile");
    const inspectionBody = module.slice(inspectionParserIndex, module.indexOf("private fun buildProfile("));
    expect(inspectionBody).not.toContain("getJSONObject(\"destination\")");
    expect(inspectionBody).not.toContain("buildEndpointParts(");
    expect(module).toContain("buildProfile(root, quality, endpoint = \"\", streamKey = \"\")");
    expect(module).toContain('requiredQualityInteger(quality, "width", 360..3_840)');
    expect(module).toContain('requiredQualityInteger(quality, "height", 360..2_160)');
    expect(module).toContain('requiredQualityInteger(quality, "fps", 15..60)');
    expect(module).toContain("SUPPORTED_STREAM_FRAME_RATES: Set<Int> = setOf(24, 25, 30, 50, 60)");
    expect(module).toContain("require(fps in SUPPORTED_STREAM_FRAME_RATES)");
    expect(module).toContain("require(rawValue is Number)");
    expect(module).toContain("value.isFinite() && value % 1.0 == 0.0");
  });
});
