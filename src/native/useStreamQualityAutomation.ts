import { useEffect, useRef, useState } from "react";
import type { StreamQualityAdvisorTarget } from "../domain/streamQualityAdvisor";
import {
  createAppliedStreamQualityAutomationDecision,
  describeRetainedStreamQualityTarget,
  describeUnarmedStreamQualityDecision,
  type StreamQualityAutomationDecision
} from "../domain/streamQualityAutomation";
import type { QualityProfileOwner, QualityProfileWriteReceipt } from "../domain/streamQualityProfileOwner";
import type { StreamStatus } from "../domain/streamState";

interface StreamQualityAutomationOptions {
  decision: StreamQualityAutomationDecision;
  decisionOwner: QualityProfileOwner | null;
  owner: QualityProfileOwner | null;
  operatorRevision: number;
  receipt: QualityProfileWriteReceipt | null;
  streamStatus: StreamStatus;
  onDecision?(decision: StreamQualityAutomationDecision): void;
  onApplyLiveTarget?(target: StreamQualityAdvisorTarget): void;
  onApplyNextTarget?(write: QualityProfileWriteReceipt): void;
}

export const useStreamQualityAutomation = ({
  decision,
  decisionOwner,
  owner,
  operatorRevision,
  receipt,
  streamStatus,
  onDecision,
  onApplyLiveTarget,
  onApplyNextTarget
}: StreamQualityAutomationOptions): StreamQualityAutomationDecision => {
  const lastDecisionKey = useRef<string | null>(null);
  const dispatchedTargetThisSession = useRef(false);
  const pendingDecision = useRef<StreamQualityAutomationDecision | null>(null);
  const activeOwner = useRef<QualityProfileOwner | null>(null);
  const reportedReceipt = useRef<QualityProfileWriteReceipt | null>(null);
  const [closedOwner, setClosedOwner] = useState<QualityProfileOwner | null>(null);
  const [queuedTarget, setQueuedTarget] = useState<{
    owner: QualityProfileOwner;
    target: StreamQualityAdvisorTarget;
  } | null>(null);
  const isTerminal = streamStatus === "idle" || streamStatus === "failed";
  const committedDecision = receipt && receipt.owner === owner && receipt.owner.operatorRevision === operatorRevision
    ? receipt.decision
    : null;

  useEffect(() => {
    if (receipt && receipt !== reportedReceipt.current) {
      reportedReceipt.current = receipt;
      if (committedDecision) onDecision?.(committedDecision);
    }
  }, [committedDecision, onDecision, receipt]);

  useEffect(() => {
    const updatePendingDecision = (next: StreamQualityAutomationDecision | null) => {
      if (pendingDecision.current === next) return;
      pendingDecision.current = next;
      setQueuedTarget(owner && next?.suggestedTarget ? { owner, target: next.suggestedTarget } : null);
    };

    if (activeOwner.current !== owner) {
      activeOwner.current = owner;
      lastDecisionKey.current = null;
      dispatchedTargetThisSession.current = false;
      updatePendingDecision(null);
    }

    if (streamStatus === "preparing") {
      lastDecisionKey.current = null;
      updatePendingDecision(null);
      return;
    }

    // Stopping is a transport transition, not a healthy observation.
    if (streamStatus === "stopping") return;

    const ownsSession = owner !== null && owner.operatorRevision === operatorRevision;
    if (!ownsSession) updatePendingDecision(null);
    const decisionIsCurrent = decisionOwner?.session === owner?.session &&
      (decisionOwner === null || decisionOwner.operatorRevision === operatorRevision);

    if (decision.command === "none" && !isTerminal) {
      lastDecisionKey.current = null;
      if (decisionIsCurrent) updatePendingDecision(null);
      return;
    }

    if (decision.command === "apply-live-target" && decision.suggestedTarget) {
      if (decision.key !== null && lastDecisionKey.current === decision.key) {
        return;
      }
      lastDecisionKey.current = decision.key;
      dispatchedTargetThisSession.current = true;
      setClosedOwner(owner);
      updatePendingDecision(null);
      onDecision?.(decision);
      onApplyLiveTarget?.(decision.suggestedTarget);
      return;
    }

    if (
      ownsSession && decisionIsCurrent && !dispatchedTargetThisSession.current &&
      decision.command === "alert" &&
      decision.deferredArm &&
      decision.suggestedTarget &&
      (streamStatus === "live" || streamStatus === "reconnecting")
    ) {
      updatePendingDecision(decision);
    }

    if (
      isTerminal &&
      ownsSession && owner &&
      pendingDecision.current?.suggestedTarget &&
      !dispatchedTargetThisSession.current
    ) {
      const appliedDecision = createAppliedStreamQualityAutomationDecision(
        pendingDecision.current,
        pendingDecision.current.suggestedTarget
      );
      lastDecisionKey.current = appliedDecision.key;
      dispatchedTargetThisSession.current = true;
      setClosedOwner(owner);
      updatePendingDecision(null);
      onApplyNextTarget?.({ owner, decision: appliedDecision });
      return;
    }

    // Terminal telemetry can keep suggesting changes using the previous run's samples.
    const reportedDecision = dispatchedTargetThisSession.current ? describeUnarmedStreamQualityDecision(decision) : decision;
    if (reportedDecision.command === "apply-next-target" || reportedDecision.key === null || lastDecisionKey.current === reportedDecision.key) {
      return;
    }

    lastDecisionKey.current = reportedDecision.key;
    onDecision?.(reportedDecision);
  }, [decision, decisionOwner, isTerminal, onApplyLiveTarget, onApplyNextTarget, onDecision, operatorRevision, owner, streamStatus]);

  const presentation = owner !== null && owner === closedOwner ? describeUnarmedStreamQualityDecision(decision) : decision;
  if (
    (streamStatus === "live" || streamStatus === "reconnecting") &&
    presentation.command === "alert" && !decision.deferredArm &&
    queuedTarget && queuedTarget.owner === owner && owner !== closedOwner && owner.operatorRevision === operatorRevision
  ) {
    return describeRetainedStreamQualityTarget(presentation, queuedTarget.target);
  }
  return isTerminal ? committedDecision ?? presentation : presentation;
};
