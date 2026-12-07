import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(path, "utf8");
const session = read("android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterModule.kt");
const nativeModule = read("android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterNativeModule.kt");
const service = read("android/app/src/main/java/com/mobilelivecaster/streaming/MediaProjectionService.kt");
const commandBus = read("android/app/src/main/java/com/mobilelivecaster/streaming/MediaProjectionServiceCommandBus.kt");
const directStream = read("android/app/src/main/java/com/mobilelivecaster/streaming/AndroidMediaCodecDirectStream.kt");
const adaptiveController = read("android/app/src/main/java/com/mobilelivecaster/streaming/NativeAdaptiveBitrateController.kt");

describe("Android live quality update acknowledgement contract", () => {
  it("validates live targets without pre-apply session mutation", () => {
    const update = kotlinBlock(session, "internal fun updateQuality(profileJson: String)");
    const commit = kotlinBlock(session, "internal fun commitLiveQualityUpdate(");

    expect(update).toContain("LiveCasterStatus.Live");
    expect(update).toContain("LiveCasterStatus.Reconnecting");
    expect(update).toContain("liveQualityUpdateCommitGuard.begin(");
    expect(update).toContain("if (!liveUpdate)");
    expect(update).toContain("if (!liveUpdate) {\n            profile = updatedProfile");
    expect(commit).toContain("profile = target.profile");
    expect(commit).toContain("liveQualityUpdateCommitGuard.runIfCurrent");
  });

  it("carries the exact target through the command request and avoids stream failure", () => {
    const update = kotlinBlock(nativeModule, "fun updateQuality(profileJson: String, promise: Promise)");

    expect(update).toContain("val target = qualityUpdate.target");
    expect(update).toContain("qualityUpdate = target");
    expect(update).toContain("preparationGeneration = target.preparationGeneration");
    expect(update).toContain("completion = { promise.resolve(LiveCasterSession.snapshot()) }");
    expect(update).toContain("recordLiveQualityUpdateFailure(target, message)");
    expect(update).not.toContain("LiveCasterSession.fail");
  });

  it("keeps requests pending through native settlement with supersession and timeout", () => {
    expect(commandBus).toContain("quality_update_superseded");
    expect(commandBus).toContain("quality_update_timeout");
    expect(commandBus).toContain("request.startTimeout()");
    expect(commandBus).toContain("request.attachSettlementListener");
    expect(commandBus).toContain("outcomeCallback?.invoke(outcome)");
    expect(commandBus).toContain("claimConditionalCompletionLocked(afterCommit)");
    expect(commandBus).toContain("quality_update_state_refresh_failed");
    expect(commandBus).not.toContain("fun finish(");
    expect(service).not.toContain("AndroidMediaProjectionServiceCommandBus.finish");
  });

  it("reports RootEncoder and direct quality telemetry after commit but before completion", () => {
    const serviceUpdate = kotlinBlock(service, "private fun updateStreamQuality(");
    const directSettlement = kotlinBlock(service, "private fun settleDirectQualityUpdate(");
    const directUpdate = sourceSlice(directStream, "fun updateProfile(", "fun requestKeyFrame()");
    const directApply = kotlinBlock(directStream, "private fun applyPendingVideoEncoderCommand()");
    const rootTelemetry = kotlinLambdaBlock(serviceUpdate, "afterCommit = {");
    const directTelemetry = kotlinLambdaBlock(directSettlement, "afterCommit = {");

    const rootCommitIndex = serviceUpdate.indexOf(
      "LiveCasterSession.commitLiveQualityUpdate(qualityTarget, effectiveTargetKbps)",
    );
    const rootTelemetryIndex = serviceUpdate.indexOf("afterCommit = {", rootCommitIndex);
    const directCommitIndex = directSettlement.indexOf(
      "LiveCasterSession.commitLiveQualityUpdate(target, effectiveTargetKbps)",
    );
    const directTelemetryIndex = directSettlement.indexOf("afterCommit = {", directCommitIndex);

    expect(serviceUpdate).toContain("setVideoBitrateOnFly(effectiveProfile.videoBitrate)");
    expect(serviceUpdate).toContain("request.completeIf");
    expect(serviceUpdate).toContain("request.reject(");
    expect(rootCommitIndex).toBeGreaterThanOrEqual(0);
    expect(rootTelemetryIndex).toBeGreaterThan(rootCommitIndex);
    expect(rootTelemetry).toContain("updateNativeRuntimeFromStream(");
    expect(directCommitIndex).toBeGreaterThanOrEqual(0);
    expect(directTelemetryIndex).toBeGreaterThan(directCommitIndex);
    expect(directTelemetry).toContain("updateNativeRuntimeFromDirectStream(");
    expect(directSettlement.indexOf("if (!completed && !request.isSettled())")).toBeGreaterThan(
      directTelemetryIndex,
    );
    expect(directUpdate).not.toContain("profile = nextProfile");
    expect(directUpdate).toContain("onComplete = onComplete");
    expect(directApply).toContain("encoder.setParameters");
    expect(directApply).toContain("executeCorrelatedDirectProfileUpdate(");
    expect(directApply).toContain("completeVideoEncoderCommand(command, result)");
  });

  it("previews adaptive targets and rolls rejected native changes back", () => {
    const serviceUpdate = kotlinBlock(service, "private fun updateStreamQuality(");
    const rollback = kotlinBlock(service, "private fun rollbackRejectedLiveQualityUpdate(");

    expect(serviceUpdate).toContain("adaptiveBitrateController.previewBaselineChange(");
    expect(serviceUpdate).toContain("request.attachOutcomeListener");
    expect(serviceUpdate).toContain("adaptiveBitrateController.recordBaselineApplied(");
    expect(rollback).toContain("liveVideoBitrateTracker.supersedeWithRollback(");
    expect(rollback).toContain("adaptiveBitrateController.recordRollbackRequested(rollbackTargetKbps)");
    expect(rollback).toContain("setVideoBitrateOnFly(rollbackProfile.videoBitrate)");
    expect(rollback).toContain("directStream.updateProfile(");
    expect(adaptiveController).toContain("fun previewBaselineChange(");
    expect(adaptiveController).toContain("fun recordBaselineApplied(");
    expect(adaptiveController).toContain("fun recordRollbackRequested(");
  });
});

function kotlinBlock(kotlinText, signature) {
  const signatureIndex = kotlinText.indexOf(signature);
  expect(signatureIndex).toBeGreaterThanOrEqual(0);
  const openingBraceIndex = kotlinText.indexOf("{", signatureIndex + signature.length);
  expect(openingBraceIndex).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let index = openingBraceIndex; index < kotlinText.length; index += 1) {
    if (kotlinText[index] === "{") depth += 1;
    if (kotlinText[index] === "}") depth -= 1;
    if (depth === 0) return kotlinText.slice(signatureIndex, index + 1);
  }
  throw new Error(`unterminated Kotlin block ${signature}`);
}

function sourceSlice(text, start, end) {
  const startIndex = text.indexOf(start);
  const endIndex = text.indexOf(end, startIndex + start.length);
  expect(startIndex).toBeGreaterThanOrEqual(0);
  expect(endIndex).toBeGreaterThan(startIndex);
  return text.slice(startIndex, endIndex);
}

function kotlinLambdaBlock(kotlinText, marker) {
  const markerIndex = kotlinText.indexOf(marker);
  expect(markerIndex).toBeGreaterThanOrEqual(0);
  const openingBraceIndex = kotlinText.indexOf("{", markerIndex);
  expect(openingBraceIndex).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let index = openingBraceIndex; index < kotlinText.length; index += 1) {
    if (kotlinText[index] === "{") depth += 1;
    if (kotlinText[index] === "}") depth -= 1;
    if (depth === 0) return kotlinText.slice(markerIndex, index + 1);
  }
  throw new Error(`unterminated Kotlin lambda ${marker}`);
}
