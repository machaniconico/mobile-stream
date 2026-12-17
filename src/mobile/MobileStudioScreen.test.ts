import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { qualityFrameRateOptions } from "../domain/profiles";

describe("MobileStudioScreen scene publication", () => {
  it("publishes local edits through the synchronous latest-scene coordinator", () => {
    const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");

    expect(source).toContain("onSceneChange: publishSceneChangeToParent");
    expect(source).toContain("latestSceneCoordinator.observeSceneProp(scene)");
    expect(source).toContain("latestSceneCoordinator.publish(nextScene)");
    expect(source).toContain("publishSceneChangeToParent(nextScene)");
    expect(source).toContain("latestSceneCoordinator.current(),");
    expect(source).not.toContain("latestSceneRef.current");
  });
});

describe("MobileStudioScreen start cancellation", () => {
  it("keeps Stop available while native publishing is still preparing", () => {
    const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");

    expect(source).toContain("const canCancelPendingStart =");
    expect(source).toContain('operationStatus.action === "start"');
    expect(source).toContain("const canPreemptPendingReconnect =");
    expect(source).toContain('operationStatus.action === "reconnect"');
    expect(source).toContain("const canRetryUnconfirmedStop =");
    expect(source).toContain('operationStatus.action === "stop"');
    expect(source).toContain('snapshot.state.status === "stopping"');
    expect(source).toContain("canCancelPendingStart ||");
    expect(source).toContain("canPreemptPendingReconnect ||");
    expect(source).toContain("canRetryUnconfirmedStop;");
    expect(source).toContain("operationBusy && !canCancelPendingStart && !canPreemptPendingReconnect");
    expect(source).toContain('snapshot.state.status === "stopping" && !canRetryUnconfirmedStop');
  });
});

describe("MobileStudioScreen pinned broadcast controls", () => {
  it("renders start and stop once, outside the studio scroller on both platforms", () => {
    const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");
    const layout = source.slice(source.indexOf("<SafeAreaView style={styles.safeArea}>"));
    const pinned = layout.slice(0, layout.indexOf("<ScrollView"));

    expect(pinned).toMatch(/<SafeAreaView style=\{styles\.safeArea\}>\s*<View/);
    expect(pinned).toContain("{startStopControls}");
    expect(pinned).toContain('label="スタジオに戻る"');
    expect(pinned).toContain('label="配信設定"');
    expect(layout.match(/\{[^{}\n]*\bstartStopControls\b[^{}\n]*\}/g)).toHaveLength(1);
  });

  it("keeps the iOS Live Setup shortcut pinned and targets the existing setup panel", () => {
    const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");
    const layout = source.slice(source.indexOf("<SafeAreaView style={styles.safeArea}>"));
    const pinned = layout.slice(0, layout.indexOf("<ScrollView"));

    expect(source).toContain('<ActionButton label="配信設定" onPress={jumpToIosLiveSetup} />');
    expect(pinned).toMatch(/!stackIosSetupShortcut \? iosSetupShortcut : null/);
    expect(pinned).toMatch(/stackIosSetupShortcut \? <View[^>]+>\{iosSetupShortcut\}/);
    expect(source).toMatch(/<Panel\s+title="配信設定"\s+onLayout=/);
    expect(source).toMatch(/\.scrollTo\(\{[^}]*animated: false\s*\}\)/);
    expect(pinned).toContain("setAndroidSetupRequested(true)");
  });

  it("offers the iOS Mixer shortcut from the Studio start without adding to the pinned controls", () => {
    const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");
    const layout = source.slice(source.indexOf("<SafeAreaView style={styles.safeArea}>"));
    const scrollStart = layout.indexOf("<ScrollView");
    const scenesStart = layout.indexOf('<Panel title="シーン">');

    expect(layout.slice(0, scrollStart)).not.toContain('label="音声ミキサー"');
    expect(layout.slice(scrollStart, scenesStart)).toMatch(/\{isIosStudio \? \([\s\S]*label="音声ミキサー"[\s\S]*onPress=\{jumpToIosMixer\}/);
    expect(source).toMatch(/<Panel\s+title="音声ミキサー"\s+onLayout=[^\n]+studioLayout\.current\.mixerY[^\n]+\s+titleRef=\{isIosStudio \? mixerTitleRef/);
    expect(source).toContain("jumpToIosStudioSection(studioLayout.current.mixerY, mixerTitleRef)");
  });
});

describe("MobileStudioScreen Android publisher selection", () => {
  it("switches the existing profile mode only from unlocked Android settings", () => {
    const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");
    const setup = source.slice(source.search(/<Panel\s+title="配信設定"/), source.indexOf('<Label text="配信タイトル" />'));

    expect(setup).toMatch(/Platform\.OS === "android"[\s\S]*?accessibilityRole="radiogroup"/);
    expect(setup).toContain('{ mode: "mediacodec", label: "MediaCodec" }');
    expect(setup).toContain('{ mode: "rootencoder", label: "RootEncoder" }');
    expect(setup).toContain('accessibilityRole="radio"');
    expect(setup).toContain("const checked = profile.androidPublisherMode === mode");
    expect(setup).toContain("accessibilityState={{ checked, disabled: setupLocked }}");
    expect(setup).toMatch(/if \(!setupLockedRef\.current && !checked\)\s*\{\s*onProfileChange\(\{ \.\.\.profile, androidPublisherMode: mode \}\)/);
  });
});

describe("shared microphone DSP controls", () => {
  const mobileSource = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");
  const webSource = readFileSync(new URL("../screens/StudioScreen.tsx", import.meta.url), "utf8");

  it("exposes EQ, voice pitch, and reverb controls on mobile and web", () => {
    for (const source of [mobileSource, webSource]) {
      expect(source).toContain("profile.micEffects.eqLowDb");
      expect(source).toContain("profile.micEffects.eqMidDb");
      expect(source).toContain("profile.micEffects.eqHighDb");
      expect(source).toContain("profile.micEffects.voicePitchSemitones");
      expect(source).toContain("profile.micEffects.reverbMix");
      expect(source).toContain("updateMicEffects({ voicePitchSemitones })");
      expect(source).toContain("updateMicEffects({ reverbMix })");
    }
  });

  it("exposes the same advanced compressor controls on mobile and web", () => {
    for (const source of [mobileSource, webSource]) {
      expect(source).toContain("profile.micEffects.compressorAdvancedEnabled");
      expect(source).toContain("profile.micEffects.compressorThresholdDb");
      expect(source).toContain("profile.micEffects.compressorRatio");
      expect(source).toContain("profile.micEffects.compressorKneeDb");
      expect(source).toContain("profile.micEffects.compressorAttackMs");
      expect(source).toContain("profile.micEffects.compressorReleaseMs");
      expect(source).toContain("profile.micEffects.compressorMakeupGainDb");
      expect(source).toContain("updateMicEffects({ compressorAdvancedEnabled: true })");
      expect(source).toContain("updateMicEffects({ compressorAdvancedEnabled: false })");
    }
  });

  it("exposes the same sidechain ducking controls on mobile and web", () => {
    for (const source of [mobileSource, webSource]) {
      expect(source).toContain("profile.micEffects.duckingEnabled");
      expect(source).toContain("profile.micEffects.duckingThresholdDb");
      expect(source).toContain("profile.micEffects.duckingAttenuationDb");
      expect(source).toContain("profile.micEffects.duckingAttackMs");
      expect(source).toContain("profile.micEffects.duckingHoldMs");
      expect(source).toContain("profile.micEffects.duckingReleaseMs");
      expect(source).toContain("updateMicEffects({ duckingEnabled: true })");
      expect(source).toContain("updateMicEffects({ duckingEnabled: false })");
    }
  });
});

describe("MobileStudioScreen subtitle and text controls", () => {
  const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");
  const liveSetupSource = readFileSync(new URL("../screens/LiveSetupScreen.tsx", import.meta.url), "utf8");

  it("exposes live-operation controls for manual subtitle and text display", () => {
    expect(source).toContain('placeholder="配信に表示する字幕・テキスト"');
    expect(source).toContain('label="字幕を表示"');
    expect(source).toContain('label="次に予約"');
    expect(source).toContain('label="固定表示"');
    expect(source).toContain('label="字幕を隠す"');
    expect(source).toContain("showTimedTextOverlay(scene, {");
    expect(source).toContain("queueTimedTextOverlay(scene, {");
    expect(source).toContain("showPersistentTextOverlay(scene, {");
    expect(source).toContain("hideTextOverlays(scene, { sourceId: targetSourceId })");
    expect(source).toContain("status.queuedPreviewText");
    expect(source).toContain("次: {queuedPreviewText || \"待機なし\"}");
    expect(source).toContain("createQuickTextOverlayDeck(quickTextDeckInput");
    expect(source).toContain("applyQuickTextOverlayDeckCue(scene, cue, quickTextPresetAction");
    expect(source).toContain("updateQuickTextOverlayDeckInput(scene, input)");
    expect(source).toContain('text="字幕デッキ"');
    expect(source).toContain("quickTextDeck.map");
  });

  it("keeps preset decks and selected text-source editing available on mobile", () => {
    expect(source).toContain("quickTextOverlayPresetGroups.map");
    expect(source).toContain("<TextOverlayStatusStrip status={textOverlayRuntimeStatus} />");
    expect(source).toContain("createTextOverlayPresetSource(presetId)");
    expect(source).toContain('text="プリセットスタイル"');
    expect(source).toContain('text="タイマー"');
    expect(source).toContain('label="今すぐ表示"');
    expect(source).toContain('label="秒数で表示"');
  });

  it("surfaces announcement redaction and truncation warnings on mobile", () => {
    expect(source).toContain("streamAnnouncementPreview.sensitiveValueRemoved");
    expect(source).toContain("streamAnnouncementPreview.truncated");
    expect(source).toContain("Discord文字数上限に合わせて短縮済み");
  });

  it("exposes preset and custom stream quality controls with accessible selection state", () => {
    expect(source).toContain('text="画質プリセット"');
    expect(source).toContain("orientedQualityResolutionOptions.map");
    expect(source).toContain('label="映像ビットレート (kbps)"');
    expect(source).toContain('label="音声ビットレート (kbps)"');
    expect(source).toContain("applyCustomQualitySettings(profile, update)");
    expect(source).toContain("selectQualityPresetPreservingOrientation(profile.quality, quality)");
    expect(source).toContain("const selected = matchesQualityPreset(profile.quality, quality)");
    expect(source).toContain("selected && styles.qualityChipActive");
    expect(source).toContain("${appliedQuality.width}×${appliedQuality.height}");
    expect(source).toContain("{appliedQuality.width}x{appliedQuality.height}");
    expect(source).toContain('accessibilityRole="radio"');
    expect(source).toContain("accessibilityState={{ selected, disabled: setupLocked }}");
    expect(source).toContain("encoderCompatibility.status");
    expect(source).toContain('label={encoderCheckBusy ? "エンコーダー確認中..." : "この端末で確認"}');
    expect(source).toContain("onPress={onEncoderCompatibilityCheck}");
    expect(source).toContain("端末のエンコーダー確認 ${encoderCompatibility.status}");
    expect(source).toContain("selectEffectiveEncoderOutput(");
    expect(source).toContain(">目標</Text>");
    expect(source).toContain(">実効出力</Text>");
    expect(source).toContain("formatEffectiveEncoderOutput(effectiveEncoderOutput)");
    expect(source).toContain("effectiveEncoderOutput.status.toUpperCase()");
    expect(source).toContain("probe.videoMeasuredFps");
    expect(source).toContain("probe.videoMeasuredFrameIntervalSampleCount");
    expect(source).toContain("format ${output}");
  });

  it("shows and selects every shared frame rate on mobile and web", () => {
    expect(qualityFrameRateOptions).toEqual([24, 25, 30, 50, 60]);

    expect(source).toContain("qualityFrameRateOptions.map((fps) => {");
    expect(source).toContain('accessibilityLabel={`${fps} フレーム毎秒`}');
    expect(source).toContain("accessibilityState={{ selected, disabled: setupLocked }}");
    expect(source).toContain("onPress={() => updateQuality({ fps })}");
    expect(source).toContain("{fps} fps");

    expect(liveSetupSource).toContain('<fieldset className="quality-custom-settings" disabled={locked}>');
    expect(liveSetupSource).toContain("qualityFrameRateOptions.map((fps) => (");
    expect(liveSetupSource).toContain("updateQuality({ fps: Number(event.target.value)");
    expect(liveSetupSource).toContain("<option key={fps} value={fps}>");
    expect(liveSetupSource).toContain("{fps} fps");
  });

  it("switches between accessible landscape and portrait stream output", () => {
    expect(source).toContain("getQualityOrientation(profile.quality)");
    expect(source).toContain("getQualityResolutionOptions(qualityOrientation)");
    expect(source).toContain("applyQualityOrientation(profile, orientation)");
    expect(source).toContain('accessibilityLabel={`${orientation === "landscape" ? "横向き" : "縦向き"}の配信`}');
    expect(source).toContain('orientation === "landscape" ? "16:9" : "9:16"');
    expect(source).toContain("quality={profile.quality}");
    expect(source).toContain("portrait && styles.previewStagePortrait");
    expect(source).toContain("aspectRatio: quality.width / quality.height");
  });

  it("exposes localized mesh controls with an explicit legacy fallback", () => {
    expect(source).toContain('updateSelectedIllustrationRig("deformationMode", "mesh-v1")');
    expect(source).toContain('updateSelectedIllustrationRig("deformationMode", "slices-v1")');
    expect(source).toContain('label="メッシュ列数"');
    expect(source).toContain('label="メッシュ行数"');
    expect(source).toContain('label="リグ分割数"');
    expect(source).toContain('label={rig.deformationMode === "mesh-v1" ? "メッシュ" : "分割"}');
  });

  it("automatically analyzes newly prepared PNGTuber art without allowing stale async results to overwrite edits", () => {
    expect(source).toContain("const assetOperationGenerationRef = useRef(0)");
    expect(source).toContain("latestSceneCoordinator.current()");
    expect(source).toContain("setupLockedRef.current");
    expect(source).toContain("completePreparedStillImageAsset({");
    expect(source).toContain("resolveNativeAvatarRigInferenceInput(preparedUri)");
    expect(source).toContain("applyPreparedStillImageAssetIfCurrent(");
    expect(source).toContain("applyStillImageAutoRigIfCurrent(");
    expect(source).toContain("古い結果は破棄しました");
    expect(source).toContain('disabled={setupLocked || assetPrepareStatus?.kind === "pending"}');
  });

  it("applies VRM picker results to the latest matching source without displaying raw native errors", () => {
    expect(source).toContain("completePreparedVrmAsset({");
    expect(source).toContain("applyPreparedVrmAssetIfCurrent(");
    expect(source).toContain("モデルの処理中にシーンまたは VRM ソースが変更されたため");
    expect(source).toContain('const message = "VRM モデル素材を準備できませんでした。"');
    expect(source).toContain('const message = "静止画素材を準備できませんでした。"');
    expect(source).toContain('const message = "自動リグの解析に失敗しました。"');
    expect(source).not.toContain("error instanceof Error ? error.message");
  });

  it("imports an entire Live2D model package through the native folder workflow", () => {
    expect(source).toContain("pickLive2DModelAsset(");
    expect(source).toContain("prepareLive2DModelAsset(");
    expect(source).toContain("completePreparedLive2DAsset({");
    expect(source).toContain("applyPreparedLive2DAssetIfCurrent(");
    expect(source).toContain('label="モデルフォルダを選択"');
    expect(source).toContain('label="パッケージを準備"');
    expect(source).toContain('placeholder="Live2D モデルフォルダ URI"');
    expect(source).not.toContain('model folder or .model3.json file URI');
    expect(source).toContain("Live2D パッケージを選択して検証しました");
    expect(source).toContain("パッケージの処理中にシーンまたは Live2D ソースが変更されたため");
    expect(source).toContain('const message = "Live2D モデルパッケージを選択できませんでした。"');
    expect(source).toContain('const message = "Live2D モデルパッケージを準備できませんでした。"');
  });

  it("shows native device resource telemetry in diagnostics", () => {
    expect(source).toContain("deviceResourceMetricLabel");
    expect(source).toContain('label="端末リソース"');
    expect(source).toContain("batteryLevelPercent");
    expect(source).toContain("lowPowerMode");
  });

  it("shows encrypted evidence persistence failures and retry controls", () => {
    expect(source).toContain("暗号化証跡ストレージ");
    expect(source).toContain('label="保存を再試行"');
    expect(source).toContain("evidencePersistence.validationRuns.pendingCount");
    expect(source).toContain("evidencePersistence.sessionSummaries.pendingCount");
    expect(source).toContain("createSupportBundle({ scene, profile, readiness, preflight, diagnostics, evidencePersistence })");
  });

  it("shows VRM render operation telemetry in current and retained diagnostics", () => {
    expect(source).toContain("vrmRenderTelemetryMetricLabel(diagnostics.nativeRuntime.composition)");
    expect(source).toContain("vrmRenderTelemetryMetricLabel(summary.nativeRuntime)");
    expect(source).toContain("vrmRenderTelemetryMetricLabel(run.nativeRuntime)");
    expect(source).toContain("render attempts ${metrics.vrmRenderAttemptCount ?? 0}");
    expect(source).toContain("success ${metrics.vrmRenderSuccessCount ?? 0}");
    expect(source).toContain("failed ${metrics.vrmRenderFailureAttemptCount ?? 0}");
    expect(source).toContain("coalesced ${metrics.vrmRenderCoalescedRequestCount ?? 0}");
    expect(source).toContain("last ${metrics.vrmLastRenderDurationMs ?? 0}ms");
    expect(source).toContain("max ${metrics.vrmMaxRenderDurationMs ?? 0}ms");
    expect(source).toContain('last failure ${metrics.vrmLastRenderFailureCode || "none"}');
  });

  it("labels real PCM evidence in mobile audio diagnostics", () => {
    expect(source).toContain("audioSilenceGuard.evidenceSource");
    expect(source).toContain("formatBroadcastPcmMeter(diagnostics.audio.audioGuard)");
    expect(source).toContain('label="音声無音ガード"');
  });

  it("shows current and retained native media continuity evidence", () => {
    expect(source).toContain("nativeRuntimeContinuityMetricLabel");
    expect(source).toContain("continuity ${continuity.status} incidents");
    expect(source).toContain("continuity ${summary.nativeRuntime.continuityStatus} incidents");
    expect(source).toContain("continuity ${run.nativeRuntime.continuityStatus} incidents");
  });

  it("shows and applies the active platform quality recommendation", () => {
    expect(source).toContain("createPlatformQualityRecommendation(profile)");
    expect(source).toContain("platformQualityRecommendation.platformLabel} の目標");
    expect(source).toContain("platformQualityRecommendation.status === \"matched\"");
    expect(source).toContain("applyPlatformQualityRecommendation(profile)");
    expect(source).toContain("platformQualityRecommendation.changes.map");
    expect(source).toContain('accessibilityRole="summary"');
  });
});

describe("MobileStudioScreen still-image mesh preview", () => {
  const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");

  it("renders the still image through the stateful mesh preview with the tracked channels", () => {
    expect(source).toMatch(
      /<MobileStillImageAvatarPreview\s+imageUri=\{source\.imageUri\}\s+rig=\{rig\}\s+motion=\{motion\}\s+blink=\{source\.blink\}\s+mouthOpen=\{source\.mouthOpen\}/
    );
    expect(source).not.toContain("source={{ uri: source.imageUri }}");
  });

  it("puts the rig map inside the rig quality panel with the live pose", () => {
    const panel = source.slice(
      source.indexOf("const MobileAvatarRigQualityPanel"),
      source.indexOf("const MobileRigScoreRow")
    );
    expect(panel).toContain(
      "<MobileStillImageRigMapCard rig={rig} motion={motion} blink={blink} mouthOpen={mouthOpen} />"
    );
    expect(source).toMatch(
      /<MobileAvatarRigQualityPanel\s+rig=\{selectedSource\.illustrationRig\}\s+motion=\{selectedSource\.motion\}/
    );
  });

  it("keeps still-image sources selectable by screen readers on the stage", () => {
    const layer = source.slice(source.indexOf("const ScenePreviewLayer"), source.indexOf("const useSceneTransitionOpacity"));
    expect(layer).toContain("onPress={() => onSelectSource?.(source.id)}");
    expect(layer).not.toMatch(/\baccessible=/);
  });

  it("renders still-image recovery outside the clipped stage and feeds the retry back into it", () => {
    const preview = source.slice(source.indexOf("const ProgramPreview"), source.indexOf("const ScenePreviewLayer"));
    const stageEnd = preview.lastIndexOf("</View>");
    expect(preview.indexOf("<MobileStillImageRecoveryList")).toBeGreaterThan(stageEnd);
    expect(preview).toContain("retryMobileStillImageSourceLoad(loads, sourceId)");
    expect(preview).toContain("reportMobileStillImageSourceLoad(loads, sourceId, imageUri, status)");
    expect(preview).toContain("imageLoads={imageLoads}");
    expect(source).toContain("imageRetryCount={imageLoads[source.id]?.retryCount}");
    expect(source).toContain("retryCount={imageRetryCount}");
    expect(source).toContain("onLoadStatusChange={onImageLoadStatusChange}");
  });
});
