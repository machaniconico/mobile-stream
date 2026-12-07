import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(path, "utf8");
const session = read("android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterModule.kt");
const nativeModule = read("android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterNativeModule.kt");
const service = read("android/app/src/main/java/com/mobilelivecaster/streaming/MediaProjectionService.kt");
const commandBus = read("android/app/src/main/java/com/mobilelivecaster/streaming/MediaProjectionServiceCommandBus.kt");

describe("Android live scene update acknowledgement contract", () => {
  it("keeps live scene state uncommitted until guarded commit", () => {
    const update = kotlinBlock(session, "internal fun updateScene(");
    const commit = kotlinBlock(session, "internal fun applyAndCommitLiveSceneUpdate(");

    expect(update).toContain("liveSceneUpdateCommitGuard.begin(");
    expect(update).toContain("if (!liveUpdate)");
    expect(update.indexOf("if (!liveUpdate)")).toBeLessThan(update.indexOf("this.renderGraphJson = renderGraphJson"));
    expect(commit).toContain("liveSceneUpdateCommitGuard.runIfCurrent");
    expect(commit.indexOf("nativeApply()")).toBeLessThan(commit.indexOf("renderGraphJson = target.renderGraphJson"));
    expect(commit).toContain("renderGraphJson = target.renderGraphJson");
  });

  it("carries the exact scene target through the native request", () => {
    const update = kotlinBlock(
      nativeModule,
      "fun updateScene(renderGraphJson: String, transitionJson: String, promise: Promise)",
    );

    expect(update).toContain("val target = sceneUpdate.target");
    expect(update).toContain("sceneUpdate = target");
    expect(update).toContain("preparationGeneration = target.preparationGeneration");
    expect(update).toContain("completion = { promise.resolve(LiveCasterSession.snapshot()) }");
    expect(update).toContain("recordLiveSceneUpdateFailure(target, message)");
    expect(update).not.toContain("dispatchRequiredControlCommand(");
  });

  it("supersedes and times out scene requests independently", () => {
    expect(commandBus).toContain("scene_update_superseded");
    expect(commandBus).toContain("scene_update_timeout");
    expect(commandBus).toContain("Android scene commands must carry their exact scene update target");
    expect(commandBus).toContain("sceneUpdate.preparationGeneration == preparationGeneration");
  });

  it("settles before committed telemetry and rejects a failed state refresh", () => {
    const completeIf = sourceSlice(commandBus, "fun completeIf(commit:", "fun reject(");
    const conditionalSettlement = sourceSlice(
      commandBus,
      "private fun claimConditionalCompletionLocked(",
      "private fun afterCommitFailureSettlement(",
    );

    expect(completeIf).toContain("completeIf(commit, afterCommit = {})");
    expect(completeIf.indexOf("!commit()")).toBeLessThan(
      completeIf.indexOf("claimConditionalCompletionLocked(afterCommit)"),
    );
    expect(conditionalSettlement.indexOf("settled = true")).toBeLessThan(
      conditionalSettlement.indexOf("timeoutFuture?.cancel(false)"),
    );
    expect(conditionalSettlement.indexOf("timeoutFuture?.cancel(false)")).toBeLessThan(
      conditionalSettlement.indexOf("afterCommit()"),
    );
    expect(conditionalSettlement).toContain("catch (error: Throwable)");
    expect(conditionalSettlement).toContain("rejection(failure.code, failure.message)");
    expect(conditionalSettlement.indexOf("afterCommit()")).toBeLessThan(
      conditionalSettlement.indexOf("completion()"),
    );
  });

  it("applies exact direct or RootEncoder scene before commit and reports it before completion", () => {
    const requestUpdate = kotlinBlock(
      service,
      "private fun updateStreamScene(request: AndroidMediaProjectionControlRequest)",
    );
    const nativeApply = sourceSlice(service, "private fun applyStreamScene(", "private fun reportAppliedSceneUpdate(");
    const committedTelemetry = kotlinLambdaBlock(requestUpdate, "afterCommit = {");

    const settlementIndex = requestUpdate.indexOf("request.completeIf");
    const commitIndex = requestUpdate.indexOf("LiveCasterSession.applyAndCommitLiveSceneUpdate(target)");
    const applyIndex = requestUpdate.indexOf("applied = applyStreamScene(");
    const telemetryIndex = requestUpdate.indexOf("afterCommit = {");
    expect(settlementIndex).toBeGreaterThanOrEqual(0);
    expect(commitIndex).toBeGreaterThan(settlementIndex);
    expect(applyIndex).toBeGreaterThan(commitIndex);
    expect(telemetryIndex).toBeGreaterThan(applyIndex);
    expect(committedTelemetry).toContain("LiveCasterSession.updateHealth(message = committedScene.message)");
    expect(committedTelemetry).toContain("reportAppliedSceneUpdate(committedScene)");
    expect(requestUpdate).toContain("target.renderGraphJson");
    expect(requestUpdate).toContain("target.transitionJson");
    expect(requestUpdate).not.toContain("consumeSceneUpdate()");

    const directPrepareIndex = nativeApply.indexOf("AndroidSceneCompositor.prepareCanvas(");
    const directParseCheckIndex = nativeApply.indexOf("composition.result.parseFailed");
    const directApplyIndex = nativeApply.indexOf("directStream.updateComposition(");
    expect(directPrepareIndex).toBeGreaterThanOrEqual(0);
    expect(directParseCheckIndex).toBeGreaterThan(directPrepareIndex);
    expect(directApplyIndex).toBeGreaterThan(directParseCheckIndex);

    const rootApplyIndex = nativeApply.indexOf("AndroidSceneCompositor.apply(");
    const rootParseCheckIndex = nativeApply.indexOf("compositionResult.parseFailed", rootApplyIndex);
    expect(rootApplyIndex).toBeGreaterThan(directApplyIndex);
    expect(rootParseCheckIndex).toBeGreaterThan(rootApplyIndex);
    expect(requestUpdate).toContain("scene_update_parse_failed");
    expect(requestUpdate).toContain("scene_update_apply_failed");
    expect(requestUpdate).toContain("if (request.isSettled()) throw error");
    const staleRejection = kotlinBlock(
      service,
      "private fun rejectStaleSceneUpdateIfPending(request: AndroidMediaProjectionControlRequest)",
    );
    expect(requestUpdate).toContain("rejectStaleSceneUpdateIfPending(request)");
    expect(staleRejection).toContain("stale_scene_update");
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
