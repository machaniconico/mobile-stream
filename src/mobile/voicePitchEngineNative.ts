import { NativeModules } from "react-native";
import { resolveVoicePitchSignalsmithEnabled } from "../domain/voicePitchEngine";

// The build flag comes from the LiveCasterNative constants. iOS exposes no such constant, so it is always false there.
export const isMobileVoicePitchSignalsmithEnabled = (): boolean =>
  resolveVoicePitchSignalsmithEnabled((NativeModules as Record<string, unknown> | undefined)?.LiveCasterNative);
