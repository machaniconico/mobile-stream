export type StoredProfileState = "absent" | "present" | "corrupt" | "unavailable";

export const shouldRunInitialDeviceQualityDiagnosis = async (input: {
  storedProfileState: StoredProfileState;
  e2eActive: boolean;
  claim: () => boolean | Promise<boolean>;
}): Promise<boolean> => {
  if (input.storedProfileState !== "absent" || input.e2eActive) return false;
  try {
    return (await input.claim()) === true;
  } catch {
    return false;
  }
};
