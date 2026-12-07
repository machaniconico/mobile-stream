import { describe, expect, it } from "vitest";
import {
  assessAndroidPlaybackCapture,
  isProductionVrmRendererBackend,
  normalizeNativeRuntimeAudioProcessing,
  normalizeNativeRuntimeAvSync,
  normalizeNativeRuntimeBitrateAdaptation,
  normalizeNativeRuntimeContinuity,
  normalizeNativeRuntimeDevice,
  normalizeNativeRuntimeEncoderFailurePolicy,
  normalizeNativeRuntimeEncoderProbe,
  normalizeNativeRuntimeNetwork,
  normalizeNativeRuntimePublishSessionId,
  normalizeNativeVrmRenderFailureCode
} from "./nativeRuntime";

describe("native VRM renderer backend classification", () => {
  it("accepts the Filament backend only on its production platform", () => {
    expect(isProductionVrmRendererBackend("ios", " FILAMENT-METAL ")).toBe(true);
    expect(isProductionVrmRendererBackend("android", "filament-opengl-es")).toBe(true);
    expect(isProductionVrmRendererBackend("ios", "filament-opengl-es")).toBe(false);
    expect(isProductionVrmRendererBackend("android", "filament-metal")).toBe(false);
  });

  it("keeps existing iOS production backend aliases accepted", () => {
    expect(isProductionVrmRendererBackend("ios", "metal")).toBe(true);
    expect(isProductionVrmRendererBackend("ios", "metal-scene-kit")).toBe(true);
    expect(isProductionVrmRendererBackend("ios", "scene-kit")).toBe(true);
  });

  it("normalizes VRM failures to privacy-safe operational codes", () => {
    expect(normalizeNativeVrmRenderFailureCode(" MODEL-IO ")).toBe("model-io");
    expect(normalizeNativeVrmRenderFailureCode("/private/avatar.vrm failed: secret-token")).toBe("render-failure");
    expect(normalizeNativeVrmRenderFailureCode(undefined)).toBe("none");
  });
});

describe("native publisher session ID normalization", () => {
  it("preserves safe opaque ASCII IDs up to 64 characters", () => {
    expect(normalizeNativeRuntimePublishSessionId("pub-42_A.z-9")).toBe("pub-42_A.z-9");
    expect(normalizeNativeRuntimePublishSessionId("p".repeat(64))).toBe("p".repeat(64));
  });

  it.each([
    undefined,
    null,
    42,
    "",
    " publish-session ",
    "publish session",
    "publish\nsession",
    "publish-セッション",
    ".publish-session",
    "publish:session",
    "publish\"session",
    "publish\\session",
    "publish?session=1",
    "p".repeat(65)
  ])("rejects an empty or invalid ID: %j", (value) => {
    expect(normalizeNativeRuntimePublishSessionId(value)).toBe("");
  });
});

describe("native live video bitrate telemetry", () => {
  it("normalizes applied targets and retained update evidence", () => {
    expect(
      normalizeNativeRuntimeBitrateAdaptation({
        status: "reduced",
        initialTargetKbps: 6_000.4,
        requestedTargetKbps: 4_300.4,
        appliedTargetKbps: 4_300.4,
        minimumAppliedKbps: 3_900.4,
        updateCount: 2.4,
        failureCount: -1,
        lastUpdatedAt: 1_784_000_000_000.4,
        controlOwner: "native",
        controllerState: "cooldown",
        baselineTargetKbps: 6_000.4,
        effectiveTargetKbps: 4_300.4,
        floorTargetKbps: 3_000.4,
        pendingTargetKbps: 4_100.6,
        automaticReductionCount: 2.4,
        automaticRestorationCount: 1.6,
        pressureSampleCount: 3.4,
        healthySampleCount: 4.6,
        cooldownRemainingMs: 7_999.6,
        recoveryEligibleInMs: 12_000.4,
        publishGeneration: 3.6,
        cumulativeReconnectCount: 1.4,
        lastDecisionAt: 1_784_000_000_100.4,
        lastDecisionReason: "Queue pressure persisted."
      })
    ).toEqual({
      status: "reduced",
      initialTargetKbps: 6_000,
      requestedTargetKbps: 4_300,
      appliedTargetKbps: 4_300,
      minimumAppliedKbps: 3_900,
      updateCount: 2,
      failureCount: 0,
      lastUpdatedAt: 1_784_000_000_000,
      controlOwner: "native",
      controllerState: "cooldown",
      baselineTargetKbps: 6_000,
      effectiveTargetKbps: 4_300,
      floorTargetKbps: 3_000,
      pendingTargetKbps: 4_101,
      automaticReductionCount: 2,
      automaticRestorationCount: 2,
      pressureSampleCount: 3,
      healthySampleCount: 5,
      cooldownRemainingMs: 8_000,
      recoveryEligibleInMs: 12_000,
      publishGeneration: 4,
      cumulativeReconnectCount: 1,
      lastDecisionAt: 1_784_000_000_100,
      lastDecisionReason: "Queue pressure persisted."
    });
  });

  it("keeps defaults compatible with payloads from older native runtimes", () => {
    expect(normalizeNativeRuntimeBitrateAdaptation(undefined)).toEqual({
      status: "unknown",
      initialTargetKbps: 0,
      requestedTargetKbps: 0,
      appliedTargetKbps: 0,
      minimumAppliedKbps: 0,
      updateCount: 0,
      failureCount: 0,
      lastUpdatedAt: 0,
      controlOwner: "none",
      controllerState: "idle",
      baselineTargetKbps: 0,
      effectiveTargetKbps: 0,
      floorTargetKbps: 0,
      pendingTargetKbps: 0,
      automaticReductionCount: 0,
      automaticRestorationCount: 0,
      pressureSampleCount: 0,
      healthySampleCount: 0,
      cooldownRemainingMs: 0,
      recoveryEligibleInMs: 0,
      publishGeneration: 0,
      cumulativeReconnectCount: 0,
      lastDecisionAt: 0,
      lastDecisionReason: ""
    });
  });

  it("bounds hostile numeric values and sanitizes untrusted controller text", () => {
    const normalized = normalizeNativeRuntimeBitrateAdaptation({
      status: "perfect" as "steady",
      appliedTargetKbps: Number.NaN,
      failureCount: 1.6,
      controlOwner: "javascript" as "native",
      controllerState: "pressure\nAuthorization: Bearer controller-secret-token-value",
      baselineTargetKbps: Number.POSITIVE_INFINITY,
      effectiveTargetKbps: Number.MAX_VALUE,
      floorTargetKbps: -100,
      pendingTargetKbps: Number.NaN,
      automaticReductionCount: -2,
      automaticRestorationCount: Number.NEGATIVE_INFINITY,
      pressureSampleCount: 4.6,
      healthySampleCount: -4,
      cooldownRemainingMs: Number.POSITIVE_INFINITY,
      recoveryEligibleInMs: Number.MAX_VALUE,
      publishGeneration: -1,
      cumulativeReconnectCount: 2.4,
      lastDecisionAt: Number.NaN,
      lastDecisionReason: `Authorization: Bearer decision-secret-token-value\n${"x".repeat(300)}`
    });

    expect(normalized).toMatchObject({
      status: "unknown",
      appliedTargetKbps: 0,
      failureCount: 2,
      controlOwner: "none",
      baselineTargetKbps: 0,
      effectiveTargetKbps: Number.MAX_SAFE_INTEGER,
      floorTargetKbps: 0,
      pendingTargetKbps: 0,
      automaticReductionCount: 0,
      automaticRestorationCount: 0,
      pressureSampleCount: 5,
      healthySampleCount: 0,
      cooldownRemainingMs: 0,
      recoveryEligibleInMs: Number.MAX_SAFE_INTEGER,
      publishGeneration: 0,
      cumulativeReconnectCount: 2,
      lastDecisionAt: 0
    });
    expect(normalized.controllerState).toBe("pressure Authorization: Bearer [redacted]");
    expect(normalized.lastDecisionReason).toContain("Bearer [redacted]");
    expect(normalized.lastDecisionReason).not.toContain("decision-secret-token-value");
    expect(normalized.lastDecisionReason).not.toContain("\n");
    expect(normalized.lastDecisionReason.length).toBeLessThanOrEqual(160);
  });
});

describe("native encoder fail-closed telemetry", () => {
  it("normalizes independent media failures and redacts the retained reason", () => {
    const normalized = normalizeNativeRuntimeEncoderFailurePolicy({
      videoConsecutiveFailureCount: 2.4,
      audioConsecutiveFailureCount: -3,
      terminalFailureCount: 1.6,
      terminalFailureIssued: true,
      lastFailureMedia: " video\n ",
      lastFailureReason: `Authorization: Bearer encoder-secret-token\n${"x".repeat(240)}`
    });

    expect(normalized).toMatchObject({
      videoConsecutiveFailureCount: 2,
      audioConsecutiveFailureCount: 0,
      terminalFailureCount: 2,
      terminalFailureIssued: true,
      lastFailureMedia: "video"
    });
    expect(normalized?.lastFailureReason).toContain("Bearer [redacted]");
    expect(normalized?.lastFailureReason).not.toContain("encoder-secret-token");
    expect(normalized?.lastFailureReason).not.toContain("\n");
    expect(normalized?.lastFailureReason.length).toBeLessThanOrEqual(160);
  });

  it("keeps older native payloads distinguishable from a reported clean policy", () => {
    expect(normalizeNativeRuntimeEncoderFailurePolicy(undefined)).toBeUndefined();
  });
});

describe("native encoder probe normalization", () => {
  it("normalizes native bridge values and redacts messages", () => {
    expect(
      normalizeNativeRuntimeEncoderProbe({
        status: "pass",
        checkedAt: 1_720_000_000_000.4,
        videoBackend: "  MediaCodec-H264  ",
        audioBackend: "MediaCodec-AAC",
        videoConfigured: true,
        audioConfigured: true,
        videoWidth: 1_280.4,
        videoHeight: 720.4,
        videoFps: 30.4,
        videoMeasuredFps: 29.97,
        videoMeasuredFrameIntervalSampleCount: 60.4,
        message: "Authorization: Bearer abcdefghijklmnopqrstuvwxyz"
      })
    ).toMatchObject({
      status: "pass",
      checkedAt: 1_720_000_000_000,
      videoBackend: "MediaCodec-H264",
      audioBackend: "MediaCodec-AAC",
      videoConfigured: true,
      audioConfigured: true,
      videoWidth: 1_280,
      videoHeight: 720,
      videoFps: 30,
      videoMeasurementReported: true,
      videoMeasuredFps: 29.97,
      videoMeasuredFrameIntervalSampleCount: 60,
      message: "Authorization: Bearer [redacted]"
    });
  });

  it("fails malformed bridge evidence closed", () => {
    expect(
      normalizeNativeRuntimeEncoderProbe({
        status: "excellent" as "pass",
        checkedAt: -10,
        videoConfigured: 1 as unknown as boolean,
        audioConfigured: false
      })
    ).toMatchObject({
      status: "unknown",
      checkedAt: 0,
      videoConfigured: false,
      audioConfigured: false,
      videoWidth: 0,
      videoHeight: 0,
      videoFps: 0,
      videoMeasurementReported: false,
      videoMeasuredFps: 0,
      videoMeasuredFrameIntervalSampleCount: 0
    });
    expect(normalizeNativeRuntimeEncoderProbe(undefined)).toBeNull();
  });
});

describe("native runtime device telemetry", () => {
  it("normalizes native network path telemetry", () => {
    expect(
      normalizeNativeRuntimeNetwork({
        status: "limited",
        transport: "cellular",
        constrained: true,
        metered: true,
        expensive: true,
        downstreamKbps: 12_345.6,
        upstreamKbps: 987.4,
        changeCount: 3.6,
        changedAt: 1_784_000_000_000.4,
        sampledAt: 1_784_000_001_000.4
      })
    ).toEqual({
      status: "limited",
      transport: "cellular",
      constrained: true,
      metered: true,
      expensive: true,
      downstreamKbps: 12_346,
      upstreamKbps: 987,
      changeCount: 4,
      changedAt: 1_784_000_000_000,
      sampledAt: 1_784_000_001_000
    });
  });

  it("fails malformed network path values closed", () => {
    expect(
      normalizeNativeRuntimeNetwork({
        status: "online" as "available",
        transport: "satellite" as "other",
        constrained: 1 as unknown as boolean,
        metered: false,
        expensive: false,
        downstreamKbps: Number.NaN,
        upstreamKbps: -20,
        changeCount: -4,
        changedAt: -10,
        sampledAt: Number.POSITIVE_INFINITY
      })
    ).toEqual({
      status: "unknown",
      transport: "unknown",
      constrained: false,
      metered: false,
      expensive: false,
      downstreamKbps: -1,
      upstreamKbps: -1,
      changeCount: 0,
      changedAt: 0,
      sampledAt: 0
    });
    expect(normalizeNativeRuntimeNetwork(undefined)).toBeUndefined();
  });

  it("does not retain a path change timestamp newer than its sample", () => {
    expect(
      normalizeNativeRuntimeNetwork({
        status: "available",
        transport: "wifi",
        changedAt: 1_784_000_002_000,
        sampledAt: 1_784_000_001_000
      })
    ).toMatchObject({
      changedAt: 1_784_000_001_000,
      sampledAt: 1_784_000_001_000
    });
  });

  it("normalizes valid device resource telemetry", () => {
    expect(
      normalizeNativeRuntimeDevice({
        thermalState: "serious",
        thermalStatusCode: 3.2,
        batteryLevelPercent: 41.6,
        charging: true,
        lowPowerMode: true,
        powerSource: "wireless",
        memoryPressureState: "warning",
        availableMemoryBytes: 134_217_728.4,
        memoryThresholdBytes: 67_108_864.6,
        sampledAt: 1_784_000_000_000.4
      })
    ).toEqual({
      thermalState: "serious",
      thermalStatusCode: 3,
      batteryLevelPercent: 42,
      charging: true,
      lowPowerMode: true,
      powerSource: "wireless",
      memoryPressureState: "warning",
      availableMemoryBytes: 134_217_728,
      memoryThresholdBytes: 67_108_865,
      sampledAt: 1_784_000_000_000
    });
  });

  it("fails unknown and malformed values closed without inventing a healthy reading", () => {
    expect(
      normalizeNativeRuntimeDevice({
        thermalState: "cool" as "nominal",
        thermalStatusCode: Number.NaN,
        batteryLevelPercent: 140,
        charging: false,
        lowPowerMode: false,
        powerSource: "solar" as "battery",
        memoryPressureState: "elevated" as "normal",
        availableMemoryBytes: Number.NaN,
        memoryThresholdBytes: -20,
        sampledAt: -20
      })
    ).toEqual({
      thermalState: "unknown",
      thermalStatusCode: -1,
      batteryLevelPercent: 100,
      charging: false,
      lowPowerMode: false,
      powerSource: "unknown",
      memoryPressureState: "unknown",
      availableMemoryBytes: -1,
      memoryThresholdBytes: -1,
      sampledAt: 0
    });
    expect(normalizeNativeRuntimeDevice(undefined)).toBeUndefined();
  });

  it("keeps unavailable battery capacity as -1", () => {
    const normalized = normalizeNativeRuntimeDevice({
        thermalState: "unknown",
        thermalStatusCode: -1,
        batteryLevelPercent: -1,
        charging: false,
        lowPowerMode: false,
        powerSource: "unknown",
        sampledAt: 0
      });

    expect(normalized?.batteryLevelPercent).toBe(-1);
    expect(normalized).not.toHaveProperty("network");
  });
});

describe("native runtime A/V sync telemetry", () => {
  it("normalizes signed drift and retained incident evidence", () => {
    expect(
      normalizeNativeRuntimeAvSync({
        status: "audio-leading",
        latestVideoTimestampMs: 12_000.4,
        latestAudioTimestampMs: 12_320.2,
        skewMs: -319.6,
        maxAbsSkewMs: 610.2,
        sampleCount: 90.4,
        outOfSyncSampleCount: 12.2,
        outOfSyncIncidentCount: 2.2,
        criticalIncidentCount: 1.2,
        consecutiveOutOfSyncSamples: 4.2,
        maxConsecutiveOutOfSyncSamples: 8.2,
        warningThresholdMs: 150,
        criticalThresholdMs: 500,
        critical: false
      })
    ).toEqual({
      status: "audio-leading",
      latestVideoTimestampMs: 12_000,
      latestAudioTimestampMs: 12_320,
      skewMs: -320,
      maxAbsSkewMs: 610,
      sampleCount: 90,
      outOfSyncSampleCount: 12,
      outOfSyncIncidentCount: 2,
      criticalIncidentCount: 1,
      consecutiveOutOfSyncSamples: 4,
      maxConsecutiveOutOfSyncSamples: 8,
      warningThresholdMs: 150,
      criticalThresholdMs: 500,
      critical: false
    });
  });

  it("fails missing telemetry closed and derives malformed native status conservatively", () => {
    expect(normalizeNativeRuntimeAvSync(undefined)).toMatchObject({
      status: "unknown",
      sampleCount: 0,
      warningThresholdMs: 150,
      criticalThresholdMs: 500,
      critical: false
    });
    expect(
      normalizeNativeRuntimeAvSync({
        status: "perfect" as "in-sync",
        skewMs: 620,
        sampleCount: 6,
        consecutiveOutOfSyncSamples: 3,
        outOfSyncSampleCount: 99
      })
    ).toMatchObject({
      status: "video-leading",
      maxAbsSkewMs: 620,
      outOfSyncSampleCount: 6,
      critical: true
    });
  });
});

describe("native runtime audio telemetry", () => {
  it("normalizes PCM levels, counters, and timestamps", () => {
    const audio = normalizeNativeRuntimeAudioProcessing({
      micEffectsEnabled: true,
      micEffectsPresetId: "broadcast",
      micEffectsSettingsReported: true,
      micEffectsInputGainDb: 20,
      micEffectsNoiseGateDb: -90,
      micEffectsCompression: 1.5,
      micEffectsCompressorAdvancedEnabled: true,
      micEffectsCompressorThresholdDb: -90,
      micEffectsCompressorRatio: 30,
      micEffectsCompressorKneeDb: 24,
      micEffectsCompressorAttackMs: 0,
      micEffectsCompressorReleaseMs: 2_000,
      micEffectsCompressorMakeupGainDb: 20,
      micEffectsCompressedSamples: 2_048.6,
      micEffectsMaximumCompressorGainReductionDb: 180,
      micEffectsEqLowDb: 20,
      micEffectsEqMidDb: -20,
      micEffectsEqHighDb: 2.5,
      micEffectsVoicePitchSemitones: -30,
      micEffectsReverbMix: 0.9,
      micEffectsDuckingEnabled: true,
      micEffectsDuckingThresholdDb: -90,
      micEffectsDuckingAttenuationDb: 50,
      micEffectsDuckingAttackMs: 0,
      micEffectsDuckingHoldMs: 2_000,
      micEffectsDuckingReleaseMs: 10,
      micEffectsDuckingSupported: true,
      micEffectsDuckingActive: true,
      micEffectsDuckedFrames: 1_234.6,
      micEffectsDuckingCurrentGain: -0.5,
      micEffectsMaximumDuckingReductionDb: 180,
      micEffectsDuckingBackend: "ios-replaykit-mixer",
      micEffectsAlgorithmicLatencyFrames: 1_411.6,
      micEffectsAlgorithmicLatencyMs: 32.4,
      micEffectsAlignmentWarmupFrames: -5,
      micEffectsAppAudioAligned: true,
      micEffectsTimestampAdjusted: true,
      micRmsLevel: 0.24,
      micPeakLevel: 1.4,
      micSampleCount: 2_048.4,
      micClippedSampleCount: 3.2,
      micLevelUpdatedAt: 1_784_000_000_000.4,
      appAudioRmsLevel: Number.NaN,
      mixedAudioPeakLevel: -0.5,
      encoderRecoveryAttemptCount: 2.6,
      encoderRecoverySuccessCount: 1.4,
      encoderRecoveryFailureCount: -1,
      encoderRecoverySuppressedInputBufferCount: 4.6,
      encoderRecoveryDroppedInputFrameCount: 959.6,
      encoderRecoveryDiscardedQueuedFrameCount: 1_024.4,
      encoderRecoveryConsecutiveFailureCount: 2.4,
      encoderRecoveryPending: true,
      encoderRecoveryRetryAfterMs: -100,
      encoderRecoveryLastStatus: -50.6,
      encoderRecoveryLastReason: "Authorization: Bearer audio-recovery-secret-token-value",
      encoderRecoveryLastRecoveryAt: 1_784_000_000_075.6,
      playbackCaptureStatus: "capturing",
      playbackCaptureBackend: "android-audio-playback-capture",
      playbackCaptureSampleRate: 44_100.4,
      playbackCapturedFrames: 132_300.4,
      playbackDroppedFrames: -2,
      playbackUnderrunFrames: 441.4,
      playbackBufferedFrames: 882.4,
      monitorLifecycleEventCount: 4.6,
      monitorRouteChangeCount: 2.4,
      monitorInterruptionCount: 1.4,
      monitorRecoveryCount: 2.4,
      monitorRecoveryFailureCount: -1,
      monitorLastRecoveryReason: "audio-track-playback-head-stall",
      monitorLastRecoveryAt: 1_784_000_000_125.6,
      monitorSuspended: true,
      micCaptureStatus: "capturing",
      micCaptureBackend: "android-audio-record",
      micCaptureSampleRate: 48_000.4,
      micCaptureFallbackFrames: 960.6,
      micCaptureLifecycleEventCount: 6.6,
      micCaptureRouteChangeCount: 2.4,
      micCaptureInterruptionCount: 1.4,
      micCaptureRecoveryCount: 2.6,
      micCaptureRecoveryFailureCount: -1,
      micCaptureUnrecoveredEventCount: -1.4,
      micCaptureLastRecoveryReason: "audio-route-changed",
      micCaptureLastRecoveryAt: 1_784_000_000_225.6,
      micCaptureSuspended: true,
      playbackCaptureLifecycleEventCount: 5.6,
      playbackCaptureRouteChangeCount: 1.4,
      playbackCaptureInterruptionCount: 2.6,
      playbackCaptureRecoveryCount: 3.4,
      playbackCaptureRecoveryFailureCount: -2,
      playbackCaptureUnrecoveredEventCount: 2.6,
      playbackCaptureLastRecoveryReason: "media-projection-resumed",
      playbackCaptureLastRecoveryAt: 1_784_000_000_325.6,
      playbackCaptureSuspended: true
    });

    expect(audio).toMatchObject({
      micEffectsSettingsReported: true,
      micEffectsInputGainDb: 12,
      micEffectsNoiseGateDb: -70,
      micEffectsCompression: 1,
      micEffectsCompressorAdvancedEnabled: true,
      micEffectsCompressorThresholdDb: -40,
      micEffectsCompressorRatio: 20,
      micEffectsCompressorKneeDb: 12,
      micEffectsCompressorAttackMs: 1,
      micEffectsCompressorReleaseMs: 1_000,
      micEffectsCompressorMakeupGainDb: 12,
      micEffectsCompressedSamples: 2_049,
      micEffectsMaximumCompressorGainReductionDb: 120,
      micEffectsEqLowDb: 12,
      micEffectsEqMidDb: -12,
      micEffectsEqHighDb: 2.5,
      micEffectsVoicePitchSemitones: -12,
      micEffectsReverbMix: 0.5,
      micEffectsDuckingEnabled: true,
      micEffectsDuckingThresholdDb: -60,
      micEffectsDuckingAttenuationDb: 24,
      micEffectsDuckingAttackMs: 5,
      micEffectsDuckingHoldMs: 1_000,
      micEffectsDuckingReleaseMs: 50,
      micEffectsDuckingSupported: true,
      micEffectsDuckingActive: true,
      micEffectsDuckedFrames: 1_235,
      micEffectsDuckingCurrentGain: 0,
      micEffectsMaximumDuckingReductionDb: 120,
      micEffectsDuckingBackend: "ios-replaykit-mixer",
      micEffectsAlgorithmicLatencyFrames: 1_412,
      micEffectsAlgorithmicLatencyMs: 32,
      micEffectsAlignmentWarmupFrames: 0,
      micEffectsAppAudioAligned: true,
      micEffectsTimestampAdjusted: true,
      micRmsLevel: 0.24,
      micPeakLevel: 1,
      micSampleCount: 2_048,
      micClippedSampleCount: 3,
      micLevelUpdatedAt: 1_784_000_000_000,
      appAudioRmsLevel: 0,
      mixedAudioPeakLevel: 0,
      encoderRecoveryAttemptCount: 3,
      encoderRecoverySuccessCount: 1,
      encoderRecoveryFailureCount: 0,
      encoderRecoverySuppressedInputBufferCount: 5,
      encoderRecoveryDroppedInputFrameCount: 960,
      encoderRecoveryDiscardedQueuedFrameCount: 1_024,
      encoderRecoveryConsecutiveFailureCount: 2,
      encoderRecoveryPending: true,
      encoderRecoveryRetryAfterMs: 0,
      encoderRecoveryLastStatus: -51,
      encoderRecoveryLastReason: "Authorization: Bearer [redacted]",
      encoderRecoveryLastRecoveryAt: 1_784_000_000_076,
      playbackCaptureSampleRate: 44_100,
      playbackCapturedFrames: 132_300,
      playbackDroppedFrames: 0,
      playbackUnderrunFrames: 441,
      playbackBufferedFrames: 882,
      playbackCaptureTelemetryComplete: false,
      monitorLifecycleEventCount: 5,
      monitorRouteChangeCount: 2,
      monitorInterruptionCount: 1,
      monitorRecoveryCount: 2,
      monitorRecoveryFailureCount: 0,
      monitorLastRecoveryReason: "audio-track-playback-head-stall",
      monitorLastRecoveryAt: 1_784_000_000_126,
      monitorSuspended: true,
      micCaptureStatus: "capturing",
      micCaptureBackend: "android-audio-record",
      micCaptureSampleRate: 48_000,
      micCaptureFallbackFrames: 961,
      micCaptureLifecycleEventCount: 7,
      micCaptureRouteChangeCount: 2,
      micCaptureInterruptionCount: 1,
      micCaptureRecoveryCount: 3,
      micCaptureRecoveryFailureCount: 0,
      micCaptureUnrecoveredEventCount: 0,
      micCaptureLastRecoveryReason: "audio-route-changed",
      micCaptureLastRecoveryAt: 1_784_000_000_226,
      micCaptureSuspended: true,
      playbackCaptureLifecycleEventCount: 6,
      playbackCaptureRouteChangeCount: 1,
      playbackCaptureInterruptionCount: 3,
      playbackCaptureRecoveryCount: 3,
      playbackCaptureRecoveryFailureCount: 0,
      playbackCaptureUnrecoveredEventCount: 3,
      playbackCaptureLastRecoveryReason: "media-projection-resumed",
      playbackCaptureLastRecoveryAt: 1_784_000_000_326,
      playbackCaptureSuspended: true
    });
  });

  it("provides conservative defaults for native versions without PCM metering", () => {
    expect(normalizeNativeRuntimeAudioProcessing(undefined)).toMatchObject({
      micEffectsSettingsReported: false,
      micEffectsInputGainDb: 0,
      micEffectsNoiseGateDb: -60,
      micEffectsCompression: 0,
      micEffectsCompressorAdvancedEnabled: false,
      micEffectsCompressorThresholdDb: -12,
      micEffectsCompressorRatio: 4,
      micEffectsCompressorKneeDb: 6,
      micEffectsCompressorAttackMs: 8,
      micEffectsCompressorReleaseMs: 120,
      micEffectsCompressorMakeupGainDb: 0,
      micEffectsCompressedSamples: 0,
      micEffectsMaximumCompressorGainReductionDb: 0,
      micEffectsEqLowDb: 0,
      micEffectsEqMidDb: 0,
      micEffectsEqHighDb: 0,
      micEffectsVoicePitchSemitones: 0,
      micEffectsReverbMix: 0,
      micEffectsDuckingEnabled: false,
      micEffectsDuckingThresholdDb: -32,
      micEffectsDuckingAttenuationDb: 12,
      micEffectsDuckingAttackMs: 20,
      micEffectsDuckingHoldMs: 180,
      micEffectsDuckingReleaseMs: 350,
      micEffectsDuckingSupported: false,
      micEffectsDuckingActive: false,
      micEffectsDuckedFrames: 0,
      micEffectsDuckingCurrentGain: 1,
      micEffectsMaximumDuckingReductionDb: 0,
      micEffectsDuckingBackend: "none",
      micEffectsAlgorithmicLatencyFrames: 0,
      micEffectsAlgorithmicLatencyMs: 0,
      micEffectsAlignmentWarmupFrames: 0,
      micEffectsAppAudioAligned: false,
      micEffectsTimestampAdjusted: false,
      micEffectsEnabled: false,
      monitorHeadphonesOnly: true,
      broadcastMicVolume: 1,
      micRmsLevel: 0,
      micPeakLevel: 0,
      micSampleCount: 0,
      micClippedSampleCount: 0,
      micLevelUpdatedAt: 0,
      appAudioSampleCount: 0,
      mixedAudioSampleCount: 0,
      encoderRecoveryAttemptCount: 0,
      encoderRecoverySuccessCount: 0,
      encoderRecoveryFailureCount: 0,
      encoderRecoverySuppressedInputBufferCount: 0,
      encoderRecoveryDroppedInputFrameCount: 0,
      encoderRecoveryDiscardedQueuedFrameCount: 0,
      encoderRecoveryConsecutiveFailureCount: 0,
      encoderRecoveryPending: false,
      encoderRecoveryRetryAfterMs: 0,
      encoderRecoveryLastStatus: 0,
      encoderRecoveryLastReason: "",
      encoderRecoveryLastRecoveryAt: 0,
      playbackCaptureStatus: "unavailable",
      playbackCaptureBackend: "none",
      playbackCapturedFrames: 0,
      playbackCaptureTelemetryComplete: false,
      monitorLifecycleEventCount: 0,
      monitorRouteChangeCount: 0,
      monitorInterruptionCount: 0,
      monitorRecoveryCount: 0,
      monitorRecoveryFailureCount: 0,
      monitorLastRecoveryReason: "",
      monitorLastRecoveryAt: 0,
      monitorSuspended: false,
      micCaptureStatus: "unavailable",
      micCaptureBackend: "none",
      micCaptureSampleRate: 0,
      micCaptureFallbackFrames: 0,
      micCaptureLifecycleEventCount: 0,
      micCaptureRouteChangeCount: 0,
      micCaptureInterruptionCount: 0,
      micCaptureRecoveryCount: 0,
      micCaptureRecoveryFailureCount: 0,
      micCaptureUnrecoveredEventCount: 0,
      micCaptureLastRecoveryReason: "",
      micCaptureLastRecoveryAt: 0,
      micCaptureSuspended: false,
      playbackCaptureLifecycleEventCount: 0,
      playbackCaptureRouteChangeCount: 0,
      playbackCaptureInterruptionCount: 0,
      playbackCaptureRecoveryCount: 0,
      playbackCaptureRecoveryFailureCount: 0,
      playbackCaptureUnrecoveredEventCount: 0,
      playbackCaptureLastRecoveryReason: "",
      playbackCaptureLastRecoveryAt: 0,
      playbackCaptureSuspended: false
    });
    expect(
      normalizeNativeRuntimeAudioProcessing({ micCaptureFallbackFrames: -480 }).micCaptureFallbackFrames
    ).toBe(0);
  });

  it("rejects a partial native mic settings proof marker", () => {
    expect(
      normalizeNativeRuntimeAudioProcessing({
        micEffectsEnabled: true,
        micEffectsPresetId: "broadcast",
        micEffectsSettingsReported: true,
        micEffectsInputGainDb: 3
      })
    ).toMatchObject({
      micEffectsSettingsReported: false,
      micEffectsInputGainDb: 3,
      micEffectsCompressorThresholdDb: -12
    });
  });

  it("requires sustained low-loss Android playback capture proof", () => {
    const ready = {
      playbackCaptureStatus: "capturing",
      playbackCaptureBackend: "android-audio-playback-capture",
      playbackCaptureSampleRate: 44_100,
      playbackCapturedFrames: 132_300,
      playbackDroppedFrames: 441,
      playbackUnderrunFrames: 2_205,
      playbackBufferedFrames: 2_205
    };

    expect(assessAndroidPlaybackCapture(ready)).toMatchObject({
      ready: true,
      telemetryComplete: true,
      durationSeconds: 3
    });
    expect(assessAndroidPlaybackCapture(normalizeNativeRuntimeAudioProcessing(ready)).ready).toBe(true);
    expect(assessAndroidPlaybackCapture({ ...ready, playbackCapturedFrames: 44_100 }).ready).toBe(false);
    expect(assessAndroidPlaybackCapture({ ...ready, playbackDroppedFrames: 1_324 }).ready).toBe(false);
    expect(assessAndroidPlaybackCapture({ ...ready, playbackUnderrunFrames: 7_000 }).ready).toBe(false);
    expect(assessAndroidPlaybackCapture({ ...ready, playbackBufferedFrames: 4_411 }).ready).toBe(false);
  });

  it("calculates underruns from delivered frames and rejects malformed capture counters", () => {
    const boundary = {
      playbackCaptureStatus: "stopped",
      playbackCaptureBackend: "android-audio-playback-capture",
      playbackCaptureSampleRate: 48_000,
      playbackCapturedFrames: 96_000,
      playbackDroppedFrames: 960,
      playbackUnderrunFrames: 4_749,
      playbackBufferedFrames: 4_800
    };

    expect(assessAndroidPlaybackCapture(boundary).ready).toBe(true);
    expect(assessAndroidPlaybackCapture({ ...boundary, playbackUnderrunFrames: 4_750 }).ready).toBe(false);
    expect(assessAndroidPlaybackCapture({ ...boundary, playbackDroppedFrames: undefined }).ready).toBe(false);
    expect(assessAndroidPlaybackCapture({ ...boundary, playbackDroppedFrames: -1 }).ready).toBe(false);
    expect(assessAndroidPlaybackCapture({ ...boundary, playbackDroppedFrames: 0.5 }).ready).toBe(false);
    expect(assessAndroidPlaybackCapture({ ...boundary, playbackCaptureSampleRate: Number.NaN }).ready).toBe(false);
    expect(assessAndroidPlaybackCapture({ ...boundary, playbackCapturedFrames: Number.POSITIVE_INFINITY }).ready).toBe(
      false
    );
  });
});

describe("native runtime continuity telemetry", () => {
  it("normalizes current stalls and retained incident counters", () => {
    expect(
      normalizeNativeRuntimeContinuity({
        status: "video-stalled",
        videoStalled: true,
        audioStalled: false,
        videoLastAdvancedAt: 1_784_000_000_000.4,
        audioLastAdvancedAt: 1_784_000_004_000.4,
        videoStallDurationMs: 6_100.6,
        audioStallDurationMs: -2,
        videoStallCount: 2.2,
        audioStallCount: 1,
        maxVideoStallDurationMs: 8_400.2,
        maxAudioStallDurationMs: Number.NaN,
        stallThresholdMs: 5_000
      })
    ).toEqual({
      status: "video-stalled",
      videoStalled: true,
      audioStalled: false,
      videoLastAdvancedAt: 1_784_000_000_000,
      audioLastAdvancedAt: 1_784_000_004_000,
      videoStallDurationMs: 6_101,
      audioStallDurationMs: 0,
      videoStallCount: 2,
      audioStallCount: 1,
      maxVideoStallDurationMs: 8_400,
      maxAudioStallDurationMs: 0,
      stallThresholdMs: 5_000
    });
  });

  it("fails missing and malformed continuity closed without inventing health", () => {
    expect(normalizeNativeRuntimeContinuity(undefined)).toMatchObject({
      status: "unknown",
      videoStalled: false,
      audioStalled: false,
      videoStallCount: 0,
      audioStallCount: 0,
      stallThresholdMs: 5_000
    });
    expect(
      normalizeNativeRuntimeContinuity({
        status: "perfect" as "healthy",
        videoStalled: true,
        stallThresholdMs: 200
      })
    ).toMatchObject({ status: "video-stalled", videoStalled: true, stallThresholdMs: 1_000 });
  });

  it("resolves contradictory native status and flags toward a stalled state", () => {
    expect(
      normalizeNativeRuntimeContinuity({
        status: "healthy",
        videoStalled: true
      })
    ).toMatchObject({ status: "video-stalled", videoStalled: true, audioStalled: false });

    expect(
      normalizeNativeRuntimeContinuity({
        status: "both-stalled",
        videoStalled: false,
        audioStalled: false
      })
    ).toMatchObject({ status: "both-stalled", videoStalled: true, audioStalled: true });
  });
});
