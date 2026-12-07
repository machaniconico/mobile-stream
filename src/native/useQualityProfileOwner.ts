import { useCallback, useReducer, type SetStateAction } from "react";
import type { StudioProfile } from "../domain/profiles";
import {
  createQualityProfileOwnerState,
  reduceQualityProfileOwner,
  type QualityProfileWriteReceipt
} from "../domain/streamQualityProfileOwner";

export const useQualityProfileOwner = (initializeProfile: () => StudioProfile) => {
  const [state, dispatch] = useReducer(reduceQualityProfileOwner, initializeProfile, (initialize) =>
    createQualityProfileOwnerState(initialize())
  );
  const setProfile = useCallback((update: SetStateAction<StudioProfile>) => {
    dispatch({ type: "operator-update", update });
  }, []);
  const beginQualitySession = useCallback((operatorRevision: number) => {
    dispatch({ type: "begin-session", operatorRevision });
  }, []);
  const commitLiveQuality = useCallback((update: (current: StudioProfile) => StudioProfile) => {
    dispatch({ type: "live-automation-update", update });
  }, []);
  const commitDeferredQuality = useCallback((write: QualityProfileWriteReceipt) => {
    dispatch({ type: "apply-deferred", ...write });
  }, []);

  return { ...state, setProfile, beginQualitySession, commitLiveQuality, commitDeferredQuality };
};
