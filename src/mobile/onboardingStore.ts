import { NativeModules } from "react-native";
import { parseOnboardingState, serializeOnboardingState, type OnboardingLoadResult, type OnboardingState } from "../domain/onboarding";

export async function loadOnboardingState(): Promise<OnboardingLoadResult> {
  try {
    const raw: unknown = await NativeModules.LiveCasterNative.loadOnboardingState();
    return raw == null || typeof raw === "string" ? parseOnboardingState(raw) : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
}

async function write(state: OnboardingState | null) {
  try {
    const json = state === null ? "" : serializeOnboardingState(state);
    return json !== null && (await NativeModules.LiveCasterNative.saveOnboardingState(json)) === true;
  } catch {
    return false;
  }
}

export const saveOnboardingState = (state: OnboardingState) => state == null ? Promise.resolve(false) : write(state);
export const clearOnboardingState = () => write(null);
