import type { DestinationProfile, QualityProfile, StudioProfile } from "./profiles";
import { applyStreamQualityAdvisorTarget } from "./streamQualityAdvisor";
import type { StreamQualityAutomationDecision } from "./streamQualityAutomation";

export interface QualityProfileOwner {
  session: number;
  operatorRevision: number;
}

export interface QualityProfileWriteReceipt {
  owner: QualityProfileOwner;
  decision: StreamQualityAutomationDecision;
}

interface QualityProfileOwnerState {
  profile: StudioProfile;
  operatorRevision: number;
  owner: QualityProfileOwner | null;
  receipt: QualityProfileWriteReceipt | null;
}

type ProfileUpdater = (current: StudioProfile) => StudioProfile;

type QualityProfileOwnerAction =
  | { type: "operator-update"; update: StudioProfile | ProfileUpdater }
  | { type: "live-automation-update"; update: ProfileUpdater }
  | { type: "begin-session"; operatorRevision: number }
  | ({ type: "apply-deferred" } & QualityProfileWriteReceipt);

const sameQuality = (a: QualityProfile, b: QualityProfile): boolean =>
  a.width === b.width && a.height === b.height && a.fps === b.fps &&
  a.videoBitrateKbps === b.videoBitrateKbps && a.audioBitrateKbps === b.audioBitrateKbps;

const sameDestination = (a: DestinationProfile, b: DestinationProfile): boolean =>
  a.platform === b.platform && a.presetId === b.presetId && a.protocol === b.protocol &&
  a.serverUrl === b.serverUrl && a.streamKey === b.streamKey;

export const createQualityProfileOwnerState = (profile: StudioProfile): QualityProfileOwnerState => ({
  profile,
  operatorRevision: 0,
  owner: null,
  receipt: null
});

export const reduceQualityProfileOwner = (
  state: QualityProfileOwnerState,
  action: QualityProfileOwnerAction
): QualityProfileOwnerState => {
  switch (action.type) {
    case "operator-update": {
      const profile = typeof action.update === "function" ? action.update(state.profile) : action.update;
      if (profile === state.profile) return state;
      const targetChanged = !sameQuality(state.profile.quality, profile.quality) ||
        !sameDestination(state.profile.destination, profile.destination);
      return { ...state, profile, operatorRevision: state.operatorRevision + (targetChanged ? 1 : 0) };
    }
    case "live-automation-update": {
      const profile = action.update(state.profile);
      return profile === state.profile ? state : { ...state, profile };
    }
    case "begin-session":
      return {
        ...state,
        owner: { session: (state.owner?.session ?? 0) + 1, operatorRevision: action.operatorRevision },
        receipt: null
      };
    case "apply-deferred": {
      const { owner, decision } = action;
      if (
        owner.session !== state.owner?.session ||
        owner.operatorRevision !== state.owner.operatorRevision ||
        owner.operatorRevision !== state.operatorRevision ||
        state.receipt ||
        decision.command !== "apply-next-target" ||
        !decision.suggestedTarget
      ) {
        return state;
      }
      const profile = applyStreamQualityAdvisorTarget(state.profile, decision.suggestedTarget);
      if (sameQuality(state.profile.quality, profile.quality)) return state;
      return { ...state, profile, receipt: { owner: state.owner, decision } };
    }
  }
};
