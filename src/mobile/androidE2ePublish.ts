import { createDestinationFromPreset, type StudioProfile } from "../domain/profiles";

export const persistProfileUnlessAndroidE2e = async (
  profile: StudioProfile,
  e2eProfileActive: boolean,
  saveProfile: (profile: StudioProfile) => Promise<void>
): Promise<void> => {
  if (!e2eProfileActive) await saveProfile(profile);
};

export const createAndroidE2ePublishProfile = (profile: StudioProfile, payload: unknown): StudioProfile | null => {
  if (typeof payload !== "object" || payload === null || !("url" in payload) || typeof payload.url !== "string") {
    return null;
  }
  const mode = ("publisherMode" in payload ? payload.publisherMode : null) ?? "mediacodec";
  if (mode !== "mediacodec" && mode !== "rootencoder") return null;

  // The exported debug activity may only target the emulator's host loopback alias.
  const match = /^(rtmp:\/\/10\.0\.2\.2(?::([0-9]{1,5}))?\/[\w-]+)\/([\w-]+)$/u.exec(payload.url);
  if (!match || match[0] !== payload.url || (match[2] && (Number(match[2]) < 1 || Number(match[2]) > 65535))) {
    return null;
  }
  return {
    ...profile,
    androidPublisherMode: mode,
    destination: { ...createDestinationFromPreset("custom-rtmp", match[3]), serverUrl: match[1] }
  };
};
