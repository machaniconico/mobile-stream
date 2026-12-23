import { NativeModules } from "react-native";

interface NativeDiagnosisLatch {
  claimInitialQualityDiagnosis?: () => Promise<unknown>;
}

export const claimInitialQualityDiagnosis = async (): Promise<boolean> => {
  try {
    const nativeModule = NativeModules.LiveCasterNative as NativeDiagnosisLatch | undefined;
    return (await nativeModule?.claimInitialQualityDiagnosis?.()) === true;
  } catch {
    return false;
  }
};
