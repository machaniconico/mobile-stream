import { normalizeSoundboardProfile, type SoundboardProfile } from "./soundboard";
import { normalizeVoicePitchEngine, type VoicePitchEngine } from "./voicePitchEngine";
import { defaultFaceTrackingProfile, normalizeFaceTrackingProfile, type FaceTrackingProfile } from "./faceTracking";
import {
  createDefaultPlatformChatSettings,
  normalizePlatformChatSettings,
  type PlatformChatSettings
} from "./platformChat";
import {
  createDefaultStreamAnnouncementSettings,
  normalizeStreamAnnouncementSettings,
  type StreamAnnouncementSettings
} from "./streamAnnouncement";

export type StreamProtocol = "rtmp" | "rtmps";
export type StreamPlatform = "custom" | "youtube-live" | "twitch";
export type AndroidPublisherMode = "rootencoder" | "mediacodec";
export type MicEffectPresetId = "clean" | "broadcast" | "bright" | "robot" | "deep" | "cute" | "room";
export type BroadcastMixerChannelId = "mic" | "appAudio" | "chatReadout";
export type YouTubePrivacyStatus = "private" | "unlisted" | "public";
export type QualityFps = 24 | 25 | 30 | 50 | 60;
export type DestinationPresetId =
  | "youtube-live-rtmps"
  | "twitch-auto"
  | "twitch-tokyo"
  | "custom-rtmps"
  | "custom-rtmp";

export interface DestinationPreset {
  id: DestinationPresetId;
  name: string;
  platform: StreamPlatform;
  protocol: StreamProtocol;
  serverUrl: string;
  streamKeyLabel: string;
}

export interface DestinationProfile {
  id: string;
  name: string;
  platform: StreamPlatform;
  presetId: DestinationPresetId;
  protocol: StreamProtocol;
  serverUrl: string;
  streamKey: string;
}

export type QualityKeyframeIntervalSec = 1 | 2 | 3 | 4;
export type QualityVideoProfile = "baseline" | "main" | "high";
export type QualityBitrateMode = "cbr" | "vbr";
export type QualityAudioSampleRateHz = 44100 | 48000;
export type QualityAudioChannels = 1 | 2;

export interface QualityEncoderSettings {
  keyframeIntervalSec: QualityKeyframeIntervalSec;
  videoProfile: QualityVideoProfile;
  bitrateMode: QualityBitrateMode;
  audioSampleRateHz: QualityAudioSampleRateHz;
  audioChannels: QualityAudioChannels;
}


export const defaultQualityEncoderSettings: Readonly<QualityEncoderSettings> = Object.freeze({
  keyframeIntervalSec: 2, videoProfile: "baseline", bitrateMode: "cbr", audioSampleRateHz: 44100, audioChannels: 2
});
export const qualityEncoderSettingsNativeSupport: Readonly<Record<keyof QualityEncoderSettings, boolean>> = Object.freeze({
  keyframeIntervalSec: true, videoProfile: true, bitrateMode: true, audioSampleRateHz: true, audioChannels: true
});
export const qualityKeyframeIntervalOptions = [1, 2, 3, 4] as const;
export const qualityVideoProfileOptions = ["baseline", "main", "high"] as const;
export const qualityBitrateModeOptions = ["cbr", "vbr"] as const;
export const qualityAudioSampleRateOptions = [44100, 48000] as const;
export const qualityAudioChannelOptions = [1, 2] as const;

const encoderKeys = Object.keys(defaultQualityEncoderSettings) as (keyof QualityEncoderSettings)[];
const encoderOptions = {
  keyframeIntervalSec: qualityKeyframeIntervalOptions,
  videoProfile: qualityVideoProfileOptions,
  bitrateMode: qualityBitrateModeOptions,
  audioSampleRateHz: qualityAudioSampleRateOptions,
  audioChannels: qualityAudioChannelOptions
};

export function resolveQualityEncoderSettings(
  quality: Partial<QualityProfile> | null | undefined,
  fallback = defaultQualityEncoderSettings
): QualityEncoderSettings {
  const resolved = { ...fallback };
  encoderKeys.forEach(<K extends keyof QualityEncoderSettings>(key: K) => {
    const value = quality?.[key];
    const options: readonly unknown[] = encoderOptions[key];
    if (value !== undefined && options.includes(value)) resolved[key] = value as QualityEncoderSettings[K];
  });
  return resolved;
}

export function sparseEncoderSettings(quality: Partial<QualityProfile>) {
  const resolved = resolveQualityEncoderSettings(quality);
  const sparse: Partial<QualityEncoderSettings> = {};
  encoderKeys.forEach(<K extends keyof QualityEncoderSettings>(key: K) => {
    if (resolved[key] !== defaultQualityEncoderSettings[key]) sparse[key] = resolved[key];
  });
  return sparse;
}

export function getUnappliedQualityEncoderSettings(quality: Partial<QualityProfile> | null | undefined) {
  const resolved = resolveQualityEncoderSettings(quality);
  return encoderKeys.filter(key => !qualityEncoderSettingsNativeSupport[key] && resolved[key] !== defaultQualityEncoderSettings[key]);
}

export interface QualityProfile extends Partial<QualityEncoderSettings> {
  id: string;
  name: string;
  width: number;
  height: number;
  fps: QualityFps;
  videoBitrateKbps: number;
  audioBitrateKbps: number;
}

export type QualityResolutionId = "360p" | "480p" | "540p" | "720p" | "900p" | "1080p";
export type QualityOrientation = "landscape" | "portrait";

export interface QualityResolutionOption {
  id: QualityResolutionId;
  label: string;
  width: number;
  height: number;
}

export interface QualitySettingRange {
  min: number;
  max: number;
  step: number;
}

export type QualitySettingsUpdate = Partial<
  Pick<QualityProfile, "width" | "height" | "fps" | "videoBitrateKbps" | "audioBitrateKbps"> & QualityEncoderSettings
>;

export interface AvatarProfile {
  id: string;
  name: string;
  mode: "pngtuber" | "live2d";
  assetPath: string;
  defaultExpression: string;
  scale: number;
}

export interface MicEffectsProfile {
  enabled: boolean;
  presetId: MicEffectPresetId;
  inputGainDb: number;
  noiseGateDb: number;
  compression: number;
  compressorAdvancedEnabled: boolean;
  compressorThresholdDb: number;
  compressorRatio: number;
  compressorKneeDb: number;
  compressorAttackMs: number;
  compressorReleaseMs: number;
  compressorMakeupGainDb: number;
  eqLowDb: number;
  eqMidDb: number;
  eqHighDb: number;
  voicePitchSemitones: number;
  voicePitchEngine: VoicePitchEngine;
  reverbMix: number;
  duckingEnabled: boolean;
  duckingThresholdDb: number;
  duckingAttenuationDb: number;
  duckingAttackMs: number;
  duckingHoldMs: number;
  duckingReleaseMs: number;
  monitorEnabled: boolean;
  monitorVolume: number;
  monitorHeadphonesOnly: boolean;
}

export interface BroadcastMixerChannel {
  volume: number;
  muted: boolean;
}

export type BroadcastMixerProfile = Record<BroadcastMixerChannelId, BroadcastMixerChannel>;

export interface MicEffectPreset {
  id: MicEffectPresetId;
  name: string;
  inputGainDb: number;
  noiseGateDb: number;
  compression: number;
  eqLowDb: number;
  eqMidDb: number;
  eqHighDb: number;
  voicePitchSemitones: number;
  reverbMix: number;
}

export interface PlatformPublishingSettings {
  title: string;
  description: string;
  privacyStatus: YouTubePrivacyStatus;
  scheduledStartMinutesFromNow: number;
  madeForKids: boolean;
  enableAutoStart: boolean;
  enableAutoStop: boolean;
  youtubeStreamId: string;
  youtubeBroadcastId: string;
  youtubeBroadcastBoundStreamId: string;
  youtubeLiveChatId: string;
  youtubeBroadcastStatus: string;
  youtubeBroadcastPrivacyStatus: YouTubePrivacyStatus | "";
  youtubeStreamStatus: string;
  youtubeStreamHealthStatus: string;
  youtubeStreamHealthIssues: string[];
  youtubeStatusCheckedAt: string;
  twitchCategory: string;
  twitchCategoryId: string;
  twitchLanguage: string;
  twitchChannelTitle: string;
  twitchChannelCategory: string;
  twitchChannelCategoryId: string;
  twitchChannelLanguage: string;
  twitchLiveStatus: string;
  twitchViewerCount: number;
  twitchStartedAt: string;
  twitchStatusCheckedAt: string;
}

export interface StudioProfile {
  destination: DestinationProfile;
  quality: QualityProfile;
  customQualityPresets: CustomQualityPreset[];
  androidPublisherMode: AndroidPublisherMode;
  avatar: AvatarProfile;
  micEffects: MicEffectsProfile;
  soundboard: SoundboardProfile;
  broadcastMixer: BroadcastMixerProfile;
  faceTracking: FaceTrackingProfile;
  platformChat: PlatformChatSettings;
  platformPublishing: PlatformPublishingSettings;
  streamAnnouncement: StreamAnnouncementSettings;
}

export const destinationPresets: DestinationPreset[] = [
  {
    id: "youtube-live-rtmps",
    name: "YouTube Live",
    platform: "youtube-live",
    protocol: "rtmps",
    serverUrl: "rtmps://a.rtmps.youtube.com/live2",
    streamKeyLabel: "Stream key"
  },
  {
    id: "twitch-auto",
    name: "Twitch Auto",
    platform: "twitch",
    protocol: "rtmps",
    serverUrl: "rtmps://ingest.global-contribute.live-video.net/app",
    streamKeyLabel: "Stream key"
  },
  {
    id: "twitch-tokyo",
    name: "Twitch Tokyo",
    platform: "twitch",
    protocol: "rtmps",
    serverUrl: "rtmps://apn10.contribute.live-video.net/app",
    streamKeyLabel: "Stream key"
  },
  {
    id: "custom-rtmps",
    name: "Custom RTMPS",
    platform: "custom",
    protocol: "rtmps",
    serverUrl: "rtmps://example.com/live",
    streamKeyLabel: "Stream key"
  },
  {
    id: "custom-rtmp",
    name: "Custom RTMP",
    platform: "custom",
    protocol: "rtmp",
    serverUrl: "rtmp://example.com/live",
    streamKeyLabel: "Stream key"
  }
];

const legacyBuiltInDestinationRoutes: Partial<
  Record<DestinationPresetId, Pick<DestinationPreset, "protocol" | "serverUrl">>
> = {
  "twitch-auto": {
    protocol: "rtmp",
    serverUrl: "rtmp://ingest.global-contribute.live-video.net/app"
  },
  "twitch-tokyo": {
    protocol: "rtmp",
    serverUrl: "rtmp://apn10.contribute.live-video.net/app"
  }
};

export const defaultDestinationPreset = destinationPresets[0];

export const defaultDestinationProfile: DestinationProfile = {
  id: `dest-${defaultDestinationPreset.id}`,
  name: defaultDestinationPreset.name,
  platform: defaultDestinationPreset.platform,
  presetId: defaultDestinationPreset.id,
  protocol: defaultDestinationPreset.protocol,
  serverUrl: defaultDestinationPreset.serverUrl,
  streamKey: ""
};

export const getDestinationPreset = (presetId: string | null | undefined): DestinationPreset | undefined =>
  destinationPresets.find((preset) => preset.id === presetId);

export const getCustomDestinationPreset = (protocol: StreamProtocol): DestinationPreset =>
  destinationPresets.find((preset) => preset.platform === "custom" && preset.protocol === protocol) ??
  destinationPresets[destinationPresets.length - 1];

export const inferStreamProtocol = (serverUrl: string): StreamProtocol | null => {
  const normalized = serverUrl.trim().toLowerCase();
  if (normalized.startsWith("rtmps://")) {
    return "rtmps";
  }
  if (normalized.startsWith("rtmp://")) {
    return "rtmp";
  }
  return null;
};

export const serverUrlWithProtocol = (serverUrl: string, protocol: StreamProtocol): string => {
  if (/^rtmps?:\/\//i.test(serverUrl)) {
    return serverUrl.replace(/^rtmps?:\/\//i, `${protocol}://`);
  }
  return getCustomDestinationPreset(protocol).serverUrl;
};

export const createDestinationFromPreset = (presetId: DestinationPresetId, streamKey = ""): DestinationProfile => {
  const preset = getDestinationPreset(presetId) ?? defaultDestinationPreset;

  return {
    id: `dest-${preset.id}`,
    name: preset.name,
    platform: preset.platform,
    presetId: preset.id,
    protocol: preset.protocol,
    serverUrl: preset.serverUrl,
    streamKey
  };
};

export const applyDestinationPreset = (profile: StudioProfile, presetId: DestinationPresetId): StudioProfile => ({
  ...profile,
  destination: createDestinationFromPreset(presetId, profile.destination.streamKey)
});

export const clearStreamKey = (profile: StudioProfile): StudioProfile => ({
  ...profile,
  destination: {
    ...profile.destination,
    streamKey: ""
  }
});

export const markDestinationCustom = (
  destination: DestinationProfile,
  update: Partial<Pick<DestinationProfile, "protocol" | "serverUrl">>
): DestinationProfile => {
  const protocol = update.protocol ?? inferStreamProtocol(update.serverUrl ?? destination.serverUrl) ?? destination.protocol;
  const customPreset = getCustomDestinationPreset(protocol);

  return {
    ...destination,
    ...update,
    id: `dest-${customPreset.id}`,
    name: customPreset.name,
    platform: customPreset.platform,
    presetId: customPreset.id,
    protocol
  };
};

export const normalizeDestinationProfile = (destination: DestinationProfile): DestinationProfile => {
  let serverUrl = normalizeDestinationValue(destination.serverUrl);
  let streamKey = normalizeDestinationValue(destination.streamKey).replace(/^\/+/, "");
  let protocol = destination.protocol;

  const streamKeyPublishUrl = splitPublishUrl(streamKey, destination.platform, true);
  if (streamKeyPublishUrl) {
    serverUrl = streamKeyPublishUrl.serverUrl;
    streamKey = streamKeyPublishUrl.streamKey;
    protocol = inferStreamProtocol(serverUrl) ?? protocol;
  } else if (!streamKey) {
    const serverPublishUrl = splitPublishUrl(serverUrl, destination.platform, false);
    if (serverPublishUrl) {
      serverUrl = serverPublishUrl.serverUrl;
      streamKey = serverPublishUrl.streamKey;
      protocol = inferStreamProtocol(serverUrl) ?? protocol;
    }
  }

  const migratedRoute = migrateLegacyBuiltInDestinationRoute(destination, protocol, serverUrl);
  protocol = migratedRoute.protocol;
  serverUrl = migratedRoute.serverUrl;

  return {
    ...destination,
    protocol,
    serverUrl,
    streamKey
  };
};

const migrateLegacyBuiltInDestinationRoute = (
  destination: DestinationProfile,
  protocol: StreamProtocol,
  serverUrl: string
): Pick<DestinationProfile, "protocol" | "serverUrl"> => {
  const legacyRoute = legacyBuiltInDestinationRoutes[destination.presetId];
  const currentPreset = getDestinationPreset(destination.presetId);
  const normalizedServerUrl = serverUrl.trim().replace(/\/+$/, "").toLowerCase();
  if (
    !legacyRoute ||
    !currentPreset ||
    destination.platform !== currentPreset.platform ||
    protocol !== legacyRoute.protocol ||
    normalizedServerUrl !== legacyRoute.serverUrl.toLowerCase()
  ) {
    return { protocol, serverUrl };
  }

  return {
    protocol: currentPreset.protocol,
    serverUrl: currentPreset.serverUrl
  };
};

export const buildPublishUrl = (destination: DestinationProfile): string => {
  const normalizedDestination = normalizeDestinationProfile(destination);
  const serverUrl = normalizedDestination.serverUrl.trim().replace(/\/+$/, "");
  const streamKey = normalizeStreamKeyForServer(serverUrl, normalizedDestination.streamKey);

  if (!streamKey) {
    return serverUrl;
  }

  if (/\{stream_key\}/i.test(serverUrl)) {
    return serverUrl.replace(/\{stream_key\}/gi, streamKey);
  }

  if (serverUrl.endsWith(`/${streamKey}`)) {
    return serverUrl;
  }

  return `${serverUrl}/${streamKey}`;
};

const splitPublishUrl = (
  value: string,
  platform: StreamPlatform,
  allowCustomSplit: boolean
): { serverUrl: string; streamKey: string } | null => {
  const normalized = value.trim();
  if (!/^rtmps?:\/\//i.test(normalized) || /\{stream_key\}/i.test(normalized)) {
    return null;
  }

  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== "rtmp:" && parsed.protocol !== "rtmps:") {
      return null;
    }

    const pathSegments = parsed.pathname.split("/").filter(Boolean);
    const streamKeyStart = getPublishUrlStreamKeyStart(platform, pathSegments, allowCustomSplit);
    if (streamKeyStart === null) {
      return null;
    }

    const streamKey = `${pathSegments.slice(streamKeyStart).join("/")}${parsed.search}`;
    if (!streamKey) {
      return null;
    }

    const endpointPath = pathSegments.slice(0, streamKeyStart).join("/");
    const endpoint = `${parsed.protocol}//${parsed.host}${endpointPath ? `/${endpointPath}` : ""}`;
    return { serverUrl: endpoint, streamKey };
  } catch {
    return null;
  }
};

const getPublishUrlStreamKeyStart = (
  platform: StreamPlatform,
  pathSegments: string[],
  allowCustomSplit: boolean
): number | null => {
  if (pathSegments.length < 2) {
    return null;
  }

  if (platform === "youtube-live") {
    return pathSegments[0]?.toLowerCase() === "live2" ? 1 : null;
  }

  if (platform === "twitch") {
    return pathSegments[0]?.toLowerCase() === "app" ? 1 : null;
  }

  return allowCustomSplit ? pathSegments.length - 1 : null;
};

const normalizeStreamKeyForServer = (serverUrl: string, streamKey: string): string => {
  const normalizedStreamKey = streamKey.trim().replace(/^\/+/, "");
  const lastServerPathSegment = getLastServerPathSegment(serverUrl);

  if (
    lastServerPathSegment &&
    normalizedStreamKey.toLowerCase().startsWith(`${lastServerPathSegment.toLowerCase()}/`)
  ) {
    return normalizedStreamKey.slice(lastServerPathSegment.length + 1);
  }

  return normalizedStreamKey;
};

const getLastServerPathSegment = (serverUrl: string): string => {
  try {
    const staticServerUrl = serverUrl.replace(/\{stream_key\}.*/i, "").replace(/\/+$/, "");
    const pathname = new URL(staticServerUrl).pathname.replace(/\/+$/, "");
    return pathname.split("/").filter(Boolean).at(-1) ?? "";
  } catch {
    return "";
  }
};

export const legacyCustomDestinationProfile: DestinationProfile = {
  id: "dest-custom",
  name: "Custom RTMPS",
  platform: "custom",
  presetId: "custom-rtmps",
  protocol: "rtmps",
  serverUrl: "rtmps://example.com/live",
  streamKey: ""
};

export const qualityProfiles: QualityProfile[] = [
  {
    id: "quality-balanced",
    name: "Balanced 720p",
    width: 1280,
    height: 720,
    fps: 30,
    videoBitrateKbps: 3500,
    audioBitrateKbps: 128
  },
  {
    id: "quality-sharp",
    name: "Sharp 1080p",
    width: 1920,
    height: 1080,
    fps: 30,
    videoBitrateKbps: 6000,
    audioBitrateKbps: 160
  },
  {
    id: "quality-motion",
    name: "Motion 720p60",
    width: 1280,
    height: 720,
    fps: 60,
    videoBitrateKbps: 5500,
    audioBitrateKbps: 160
  },
  {
    id: "quality-lightweight", name: "Lightweight 480p", width: 848, height: 480,
    fps: 30, videoBitrateKbps: 1500, audioBitrateKbps: 96
  },
  {
    id: "quality-ultra", name: "Ultra 1080p60", width: 1920, height: 1080,
    fps: 60, videoBitrateKbps: 9000, audioBitrateKbps: 160
  }
];

export const qualityResolutionOptions: QualityResolutionOption[] = [
  { id: "360p", label: "360p", width: 640, height: 360 },
  { id: "480p", label: "480p", width: 848, height: 480 },
  { id: "540p", label: "540p", width: 960, height: 540 },
  { id: "720p", label: "720p", width: 1280, height: 720 },
  { id: "900p", label: "900p", width: 1600, height: 900 },
  { id: "1080p", label: "1080p", width: 1920, height: 1080 }
];

export const qualityFrameRateOptions: readonly QualityFps[] = [24, 25, 30, 50, 60];

export function getQualityOrientation(
  quality: Pick<QualityProfile, "width" | "height">
): QualityOrientation {
  return quality.height > quality.width ? "portrait" : "landscape";
}

export function getQualityResolutionOptions(
  orientation: QualityOrientation
): QualityResolutionOption[] {
  return qualityResolutionOptions.map((option) =>
    orientation === "portrait"
      ? { ...option, width: option.height, height: option.width }
      : { ...option }
  );
}

export const qualitySettingsLimits: {
  videoBitrateKbps: QualitySettingRange;
  audioBitrateKbps: QualitySettingRange;
} = {
  videoBitrateKbps: { min: 900, max: 12000, step: 50 },
  audioBitrateKbps: { min: 64, max: 320, step: 32 }
};

export const applyCustomQualitySettings = (profile: StudioProfile, update: QualitySettingsUpdate): StudioProfile => ({
  ...profile,
  quality: createCustomQualityProfile(update, normalizeQualityProfile(profile.quality))
});

export function applyQualityOrientation(
  profile: StudioProfile,
  orientation: QualityOrientation
): StudioProfile {
  if (getQualityOrientation(profile.quality) === orientation) {
    return profile;
  }

  return applyCustomQualitySettings(profile, {
    width: profile.quality.height,
    height: profile.quality.width
  });
}

export const normalizeQualityProfile = (
  quality: Partial<QualityProfile> | null | undefined
): QualityProfile => {
  const fallback = qualityProfiles[0];
  const preset = qualityProfiles.find((qualityProfile) => qualityProfile.id === quality?.id);

  if (preset) {
    return preset;
  }

  if (!quality || !hasCustomQualitySettings(quality)) {
    return fallback;
  }

  return createCustomQualityProfile(quality, fallback);
};

const createCustomQualityProfile = (
  update: QualitySettingsUpdate,
  fallback: QualityProfile
): QualityProfile => {
  const requestedWidth = finiteDimensionOrFallback(update.width, fallback.width);
  const requestedHeight = finiteDimensionOrFallback(update.height, fallback.height);
  const orientation = getQualityOrientation({ width: requestedWidth, height: requestedHeight });
  const width = normalizeEvenDimension(
    requestedWidth,
    fallback.width,
    orientation === "portrait" ? 360 : 640,
    orientation === "portrait" ? 2160 : 3840
  );
  const height = normalizeEvenDimension(
    requestedHeight,
    fallback.height,
    orientation === "portrait" ? 640 : 360,
    orientation === "portrait" ? 3840 : 2160
  );
  const fps = normalizeQualityFps(update.fps, fallback.fps);
  const videoBitrateKbps = normalizeIntegerSetting(
    update.videoBitrateKbps,
    fallback.videoBitrateKbps,
    qualitySettingsLimits.videoBitrateKbps
  );
  const audioBitrateKbps = normalizeIntegerSetting(
    update.audioBitrateKbps,
    fallback.audioBitrateKbps,
    qualitySettingsLimits.audioBitrateKbps
  );

  return {
    id: "quality-custom",
    name: `Custom ${Math.min(width, height)}p${fps}${orientation === "portrait" ? " Portrait" : ""}`,
    width,
    height,
    fps,
    videoBitrateKbps,
    audioBitrateKbps,
    ...sparseEncoderSettings(resolveQualityEncoderSettings(update, resolveQualityEncoderSettings(fallback)))
  };
};

export const selectQualityPresetPreservingOrientation = (
  currentQuality: Pick<QualityProfile, "width" | "height">,
  preset: QualityProfile
): QualityProfile => {
  if (getQualityOrientation(currentQuality) === getQualityOrientation(preset)) {
    return preset;
  }

  return createCustomQualityProfile(
    {
      width: preset.height,
      height: preset.width,
      fps: preset.fps,
      videoBitrateKbps: preset.videoBitrateKbps,
      audioBitrateKbps: preset.audioBitrateKbps
    },
    preset
  );
};

export const matchesQualityPreset = (
  quality: QualityProfile,
  preset: QualityProfile
): boolean => {
  return matchesCustomQualityPreset(quality, selectQualityPresetPreservingOrientation(quality, preset));
};

export const matchesCustomQualityPreset = (quality: QualityProfile, appliedPreset: CustomQualityPreset): boolean => {
  const current = resolveQualityEncoderSettings(quality);
  const saved = resolveQualityEncoderSettings(appliedPreset);

  return (
    quality.width === appliedPreset.width &&
    quality.height === appliedPreset.height &&
    quality.fps === appliedPreset.fps &&
    quality.videoBitrateKbps === appliedPreset.videoBitrateKbps &&
    quality.audioBitrateKbps === appliedPreset.audioBitrateKbps &&
    encoderKeys.every(key => current[key] === saved[key])
  );
};

const hasCustomQualitySettings = (quality: Partial<QualityProfile>): boolean =>
  typeof quality.id === "string" ||
  quality.width !== undefined ||
  quality.height !== undefined ||
  quality.fps !== undefined ||
  quality.videoBitrateKbps !== undefined ||
  quality.audioBitrateKbps !== undefined ||
  Object.keys(sparseEncoderSettings(quality)).length > 0;

const finiteDimensionOrFallback = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const normalizeEvenDimension = (value: unknown, fallback: number, min: number, max: number): number => {
  const finiteValue = finiteDimensionOrFallback(value, fallback);
  return Math.round(Math.max(min, Math.min(max, finiteValue)) / 2) * 2;
};

const normalizeQualityFps = (value: unknown, fallback: QualityFps): QualityFps =>
  isQualityFps(value) ? value : fallback;

const isQualityFps = (value: unknown): value is QualityFps =>
  typeof value === "number" && qualityFrameRateOptions.includes(value as QualityFps);

const normalizeIntegerSetting = (
  value: unknown,
  fallback: number,
  limits: QualitySettingRange
): number => {
  const finiteValue = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.round(Math.max(limits.min, Math.min(limits.max, finiteValue)));
};

export const defaultAvatarProfile: AvatarProfile = {
  id: "avatar-default",
  name: "Default PNGTuber",
  mode: "pngtuber",
  assetPath: "assets/avatar/default",
  defaultExpression: "neutral",
  scale: 1
};

export const micEffectPresets: MicEffectPreset[] = [
  {
    id: "clean",
    name: "Clean",
    inputGainDb: 0,
    noiseGateDb: -60,
    compression: 0.15,
    eqLowDb: 0,
    eqMidDb: 0,
    eqHighDb: 0,
    voicePitchSemitones: 0,
    reverbMix: 0
  },
  {
    id: "broadcast",
    name: "Broadcast",
    inputGainDb: 3,
    noiseGateDb: -46,
    compression: 0.62,
    eqLowDb: 1.5,
    eqMidDb: 1,
    eqHighDb: 2,
    voicePitchSemitones: 0,
    reverbMix: 0.04
  },
  {
    id: "bright",
    name: "Bright",
    inputGainDb: 2,
    noiseGateDb: -50,
    compression: 0.36,
    eqLowDb: -1,
    eqMidDb: 0.5,
    eqHighDb: 3,
    voicePitchSemitones: 0,
    reverbMix: 0.02
  },
  {
    id: "robot",
    name: "Robot",
    inputGainDb: 0,
    noiseGateDb: -54,
    compression: 0.5,
    eqLowDb: -2,
    eqMidDb: 2,
    eqHighDb: 0,
    voicePitchSemitones: -2,
    reverbMix: 0.12
  },
  {
    id: "deep",
    name: "Deep",
    inputGainDb: 1,
    noiseGateDb: -50,
    compression: 0.55,
    eqLowDb: 3,
    eqMidDb: 1,
    eqHighDb: -2,
    voicePitchSemitones: -4,
    reverbMix: 0.06
  },
  {
    id: "cute",
    name: "Cute",
    inputGainDb: 1,
    noiseGateDb: -50,
    compression: 0.45,
    eqLowDb: -2,
    eqMidDb: 1,
    eqHighDb: 3,
    voicePitchSemitones: 4,
    reverbMix: 0.05
  },
  {
    id: "room",
    name: "Room",
    inputGainDb: 0,
    noiseGateDb: -55,
    compression: 0.3,
    eqLowDb: 0,
    eqMidDb: 0,
    eqHighDb: 1,
    voicePitchSemitones: 0,
    reverbMix: 0.28
  }
];

export const defaultMicEffectsProfile: MicEffectsProfile = {
  enabled: false,
  presetId: "clean",
  inputGainDb: 0,
  noiseGateDb: -60,
  compression: 0.15,
  compressorAdvancedEnabled: false,
  compressorThresholdDb: -12,
  compressorRatio: 4,
  compressorKneeDb: 6,
  compressorAttackMs: 8,
  compressorReleaseMs: 120,
  compressorMakeupGainDb: 0,
  eqLowDb: 0,
  eqMidDb: 0,
  eqHighDb: 0,
  voicePitchSemitones: 0,
  voicePitchEngine: "legacy",
  reverbMix: 0,
  duckingEnabled: false,
  duckingThresholdDb: -32,
  duckingAttenuationDb: 12,
  duckingAttackMs: 20,
  duckingHoldMs: 180,
  duckingReleaseMs: 350,
  monitorEnabled: false,
  monitorVolume: 0.45,
  monitorHeadphonesOnly: true
};

export const broadcastMixerChannels: Array<{
  id: BroadcastMixerChannelId;
  label: string;
  shortLabel: string;
}> = [
  { id: "mic", label: "Mic", shortLabel: "Mic" },
  { id: "appAudio", label: "App audio", shortLabel: "App" },
  { id: "chatReadout", label: "Chat readout", shortLabel: "Chat" }
];

export const defaultBroadcastMixerProfile: BroadcastMixerProfile = {
  mic: { volume: 1, muted: false },
  appAudio: { volume: 0.85, muted: false },
  chatReadout: { volume: 0.85, muted: false }
};

export const defaultPlatformPublishingSettings: PlatformPublishingSettings = {
  title: "MobileLiveCaster Live",
  description: "",
  privacyStatus: "private",
  scheduledStartMinutesFromNow: 10,
  madeForKids: false,
  enableAutoStart: true,
  enableAutoStop: true,
  youtubeStreamId: "",
  youtubeBroadcastId: "",
  youtubeBroadcastBoundStreamId: "",
  youtubeLiveChatId: "",
  youtubeBroadcastStatus: "",
  youtubeBroadcastPrivacyStatus: "",
  youtubeStreamStatus: "",
  youtubeStreamHealthStatus: "",
  youtubeStreamHealthIssues: [],
  youtubeStatusCheckedAt: "",
  twitchCategory: "Just Chatting",
  twitchCategoryId: "",
  twitchLanguage: "ja",
  twitchChannelTitle: "",
  twitchChannelCategory: "",
  twitchChannelCategoryId: "",
  twitchChannelLanguage: "",
  twitchLiveStatus: "",
  twitchViewerCount: 0,
  twitchStartedAt: "",
  twitchStatusCheckedAt: ""
};

export const getMicEffectPreset = (presetId: string | null | undefined): MicEffectPreset | undefined =>
  micEffectPresets.find((preset) => preset.id === presetId);

export const applyMicEffectPreset = (profile: StudioProfile, presetId: MicEffectPresetId): StudioProfile => {
  const preset = getMicEffectPreset(presetId) ?? micEffectPresets[0];

  return {
    ...profile,
    micEffects: {
      ...profile.micEffects,
      presetId: preset.id,
      inputGainDb: preset.inputGainDb,
      noiseGateDb: preset.noiseGateDb,
      compression: preset.compression,
      compressorAdvancedEnabled: false,
      compressorThresholdDb: defaultMicEffectsProfile.compressorThresholdDb,
      compressorRatio: defaultMicEffectsProfile.compressorRatio,
      compressorKneeDb: defaultMicEffectsProfile.compressorKneeDb,
      compressorAttackMs: defaultMicEffectsProfile.compressorAttackMs,
      compressorReleaseMs: defaultMicEffectsProfile.compressorReleaseMs,
      compressorMakeupGainDb: defaultMicEffectsProfile.compressorMakeupGainDb,
      eqLowDb: preset.eqLowDb,
      eqMidDb: preset.eqMidDb,
      eqHighDb: preset.eqHighDb,
      voicePitchSemitones: preset.voicePitchSemitones,
      reverbMix: preset.reverbMix
    }
  };
};

export const applyEmergencyBroadcastMute = (profile: StudioProfile): StudioProfile => ({
  ...profile,
  micEffects: {
    ...profile.micEffects,
    monitorEnabled: false,
    monitorVolume: 0
  },
  soundboard: {
    ...profile.soundboard,
    bgm: { ...profile.soundboard.bgm, muted: true, volume: 0 },
    se: { ...profile.soundboard.se, muted: true, volume: 0 }
  },
  broadcastMixer: {
    mic: { ...profile.broadcastMixer.mic, muted: true, volume: 0 },
    appAudio: { ...profile.broadcastMixer.appAudio, muted: true, volume: 0 },
    chatReadout: { ...profile.broadcastMixer.chatReadout, muted: true, volume: 0 }
  }
});

export const createDefaultStudioProfile = (): StudioProfile => ({
  destination: { ...defaultDestinationProfile },
  quality: qualityProfiles[0],
  customQualityPresets: [],
  androidPublisherMode: "rootencoder",
  avatar: { ...defaultAvatarProfile },
  micEffects: { ...defaultMicEffectsProfile },
  soundboard: normalizeSoundboardProfile(null),
  broadcastMixer: cloneBroadcastMixerProfile(defaultBroadcastMixerProfile),
  faceTracking: { ...defaultFaceTrackingProfile },
  platformChat: createDefaultPlatformChatSettings(),
  platformPublishing: { ...defaultPlatformPublishingSettings },
  streamAnnouncement: createDefaultStreamAnnouncementSettings()
});

export const redactStreamKey = (streamKey: string): string => {
  if (!streamKey) {
    return "not set";
  }
  if (streamKey.length <= 6) {
    return "*".repeat(streamKey.length);
  }
  return `${streamKey.slice(0, 3)}${"*".repeat(Math.max(3, streamKey.length - 6))}${streamKey.slice(-3)}`;
};

export const normalizeStudioProfile = (profile: Partial<StudioProfile> | null | undefined): StudioProfile => {
  const fallback = createDefaultStudioProfile();
  const quality = normalizeQualityProfile(profile?.quality);
  const persistedDestination = profile?.destination;
  const preset =
    getDestinationPreset(persistedDestination?.presetId) ??
    destinationPresets.find(
      (destinationPreset) =>
        destinationPreset.serverUrl === persistedDestination?.serverUrl &&
        destinationPreset.protocol === persistedDestination?.protocol
    ) ??
    (persistedDestination?.protocol ? getCustomDestinationPreset(persistedDestination.protocol) : defaultDestinationPreset);
  const destination = normalizeDestinationProfile({
    id: persistedDestination?.id ?? `dest-${preset.id}`,
    name: persistedDestination?.name ?? preset.name,
    platform: persistedDestination?.platform ?? preset.platform,
    presetId: persistedDestination?.presetId ?? preset.id,
    protocol: persistedDestination?.protocol ?? preset.protocol,
    serverUrl: persistedDestination?.serverUrl ?? preset.serverUrl,
    streamKey: persistedDestination?.streamKey ?? ""
  });

  return {
    destination,
    quality,
    customQualityPresets: normalizeCustomQualityPresets(profile?.customQualityPresets),
    androidPublisherMode: normalizeAndroidPublisherMode(profile?.androidPublisherMode),
    avatar: {
      ...fallback.avatar,
      ...profile?.avatar
    },
    micEffects: normalizeMicEffectsProfile(profile?.micEffects),
    soundboard: normalizeSoundboardProfile(profile?.soundboard),
    broadcastMixer: normalizeBroadcastMixerProfile(profile?.broadcastMixer),
    faceTracking: normalizeFaceTrackingProfile(profile?.faceTracking),
    platformChat: normalizePlatformChatSettings(profile?.platformChat ?? fallback.platformChat),
    platformPublishing: normalizePlatformPublishingSettings(profile?.platformPublishing),
    streamAnnouncement: normalizeStreamAnnouncementSettings(profile?.streamAnnouncement)
  };
};

export const normalizeBroadcastMixerProfile = (
  mixer: Partial<BroadcastMixerProfile> | null | undefined
): BroadcastMixerProfile => ({
  mic: normalizeBroadcastMixerChannel(mixer?.mic, defaultBroadcastMixerProfile.mic),
  appAudio: normalizeBroadcastMixerChannel(mixer?.appAudio, defaultBroadcastMixerProfile.appAudio),
  chatReadout: normalizeBroadcastMixerChannel(mixer?.chatReadout, defaultBroadcastMixerProfile.chatReadout)
});

const normalizeAndroidPublisherMode = (mode: unknown): AndroidPublisherMode =>
  mode === "mediacodec" ? "mediacodec" : "rootencoder";

export const normalizePlatformPublishingSettings = (
  settings: Partial<PlatformPublishingSettings> | null | undefined
): PlatformPublishingSettings => {
  const fallback = defaultPlatformPublishingSettings;
  const privacyStatus: YouTubePrivacyStatus =
    settings?.privacyStatus === "public" || settings?.privacyStatus === "unlisted" || settings?.privacyStatus === "private"
      ? settings.privacyStatus
      : fallback.privacyStatus;
  const normalizedYoutubeBroadcastPrivacyStatus = normalizeSingleLine(settings?.youtubeBroadcastPrivacyStatus).toLowerCase();
  const youtubeBroadcastPrivacyStatus: YouTubePrivacyStatus | "" =
    normalizedYoutubeBroadcastPrivacyStatus === "public" ||
    normalizedYoutubeBroadcastPrivacyStatus === "unlisted" ||
    normalizedYoutubeBroadcastPrivacyStatus === "private"
      ? normalizedYoutubeBroadcastPrivacyStatus
      : "";

  return {
    title: normalizeSingleLine(settings?.title || fallback.title).slice(0, 100) || fallback.title,
    description: normalizeMultiline(settings?.description).slice(0, 5000),
    privacyStatus,
    scheduledStartMinutesFromNow: Math.round(
      clampNumber(settings?.scheduledStartMinutesFromNow ?? fallback.scheduledStartMinutesFromNow, 1, 10080)
    ),
    madeForKids: settings?.madeForKids ?? fallback.madeForKids,
    enableAutoStart: settings?.enableAutoStart ?? fallback.enableAutoStart,
    enableAutoStop: settings?.enableAutoStop ?? fallback.enableAutoStop,
    youtubeStreamId: normalizeSingleLine(settings?.youtubeStreamId).slice(0, 180),
    youtubeBroadcastId: normalizeSingleLine(settings?.youtubeBroadcastId).slice(0, 180),
    youtubeBroadcastBoundStreamId: normalizeSingleLine(settings?.youtubeBroadcastBoundStreamId).slice(0, 180),
    youtubeLiveChatId: normalizeSingleLine(settings?.youtubeLiveChatId).slice(0, 180),
    youtubeBroadcastStatus: normalizeSingleLine(settings?.youtubeBroadcastStatus).slice(0, 40),
    youtubeBroadcastPrivacyStatus,
    youtubeStreamStatus: normalizeSingleLine(settings?.youtubeStreamStatus).slice(0, 40),
    youtubeStreamHealthStatus: normalizeSingleLine(settings?.youtubeStreamHealthStatus).slice(0, 40),
    youtubeStreamHealthIssues: Array.isArray(settings?.youtubeStreamHealthIssues)
      ? settings.youtubeStreamHealthIssues.map(normalizeSingleLine).filter(Boolean).slice(0, 12)
      : [],
    youtubeStatusCheckedAt: normalizeDateString(settings?.youtubeStatusCheckedAt),
    twitchCategory: normalizeSingleLine(settings?.twitchCategory || fallback.twitchCategory).slice(0, 140),
    twitchCategoryId: normalizeSingleLine(settings?.twitchCategoryId).slice(0, 80),
    twitchLanguage: normalizeSingleLine(settings?.twitchLanguage || fallback.twitchLanguage).slice(0, 12).toLowerCase(),
    twitchChannelTitle: normalizeSingleLine(settings?.twitchChannelTitle).slice(0, 100),
    twitchChannelCategory: normalizeSingleLine(settings?.twitchChannelCategory).slice(0, 140),
    twitchChannelCategoryId: normalizeSingleLine(settings?.twitchChannelCategoryId).slice(0, 80),
    twitchChannelLanguage: normalizeSingleLine(settings?.twitchChannelLanguage).slice(0, 12).toLowerCase(),
    twitchLiveStatus: normalizeSingleLine(settings?.twitchLiveStatus).slice(0, 40),
    twitchViewerCount: Math.round(clampNumber(settings?.twitchViewerCount ?? fallback.twitchViewerCount, 0, 10_000_000)),
    twitchStartedAt: normalizeSingleLine(settings?.twitchStartedAt).slice(0, 80),
    twitchStatusCheckedAt: normalizeDateString(settings?.twitchStatusCheckedAt)
  };
};

const normalizeMicEffectsProfile = (micEffects: Partial<MicEffectsProfile> | null | undefined): MicEffectsProfile => {
  const preset = getMicEffectPreset(micEffects?.presetId) ?? micEffectPresets[0];

  return {
    enabled: micEffects?.enabled ?? defaultMicEffectsProfile.enabled,
    presetId: preset.id,
    inputGainDb: normalizeMicEffectNumber(micEffects?.inputGainDb, preset.inputGainDb, -12, 12),
    noiseGateDb: normalizeMicEffectNumber(micEffects?.noiseGateDb, preset.noiseGateDb, -70, -25),
    compression: normalizeMicEffectNumber(micEffects?.compression, preset.compression, 0, 1),
    compressorAdvancedEnabled: micEffects?.compressorAdvancedEnabled === true,
    compressorThresholdDb: normalizeMicEffectNumber(
      micEffects?.compressorThresholdDb,
      defaultMicEffectsProfile.compressorThresholdDb,
      -40,
      -3
    ),
    compressorRatio: normalizeMicEffectNumber(
      micEffects?.compressorRatio,
      defaultMicEffectsProfile.compressorRatio,
      1,
      20
    ),
    compressorKneeDb: normalizeMicEffectNumber(
      micEffects?.compressorKneeDb,
      defaultMicEffectsProfile.compressorKneeDb,
      0,
      12
    ),
    compressorAttackMs: normalizeMicEffectNumber(
      micEffects?.compressorAttackMs,
      defaultMicEffectsProfile.compressorAttackMs,
      1,
      100
    ),
    compressorReleaseMs: normalizeMicEffectNumber(
      micEffects?.compressorReleaseMs,
      defaultMicEffectsProfile.compressorReleaseMs,
      20,
      1_000
    ),
    compressorMakeupGainDb: normalizeMicEffectNumber(
      micEffects?.compressorMakeupGainDb,
      defaultMicEffectsProfile.compressorMakeupGainDb,
      0,
      12
    ),
    eqLowDb: normalizeMicEffectNumber(micEffects?.eqLowDb, defaultMicEffectsProfile.eqLowDb, -12, 12),
    eqMidDb: normalizeMicEffectNumber(micEffects?.eqMidDb, defaultMicEffectsProfile.eqMidDb, -12, 12),
    eqHighDb: normalizeMicEffectNumber(micEffects?.eqHighDb, defaultMicEffectsProfile.eqHighDb, -12, 12),
    voicePitchSemitones: normalizeMicEffectNumber(
      micEffects?.voicePitchSemitones,
      defaultMicEffectsProfile.voicePitchSemitones,
      -12,
      12
    ),
    voicePitchEngine: normalizeVoicePitchEngine(micEffects?.voicePitchEngine),
    reverbMix: normalizeMicEffectNumber(micEffects?.reverbMix, defaultMicEffectsProfile.reverbMix, 0, 0.5),
    duckingEnabled: micEffects?.duckingEnabled === true,
    duckingThresholdDb: normalizeMicEffectNumber(
      micEffects?.duckingThresholdDb,
      defaultMicEffectsProfile.duckingThresholdDb,
      -60,
      -10
    ),
    duckingAttenuationDb: normalizeMicEffectNumber(
      micEffects?.duckingAttenuationDb,
      defaultMicEffectsProfile.duckingAttenuationDb,
      0,
      24
    ),
    duckingAttackMs: normalizeMicEffectNumber(
      micEffects?.duckingAttackMs,
      defaultMicEffectsProfile.duckingAttackMs,
      5,
      250
    ),
    duckingHoldMs: normalizeMicEffectNumber(
      micEffects?.duckingHoldMs,
      defaultMicEffectsProfile.duckingHoldMs,
      0,
      1_000
    ),
    duckingReleaseMs: normalizeMicEffectNumber(
      micEffects?.duckingReleaseMs,
      defaultMicEffectsProfile.duckingReleaseMs,
      50,
      2_000
    ),
    monitorEnabled: micEffects?.monitorEnabled ?? defaultMicEffectsProfile.monitorEnabled,
    monitorVolume: clampNumber(micEffects?.monitorVolume ?? defaultMicEffectsProfile.monitorVolume, 0, 1),
    monitorHeadphonesOnly: micEffects?.monitorHeadphonesOnly ?? defaultMicEffectsProfile.monitorHeadphonesOnly
  };
};

const normalizeBroadcastMixerChannel = (
  channel: Partial<BroadcastMixerChannel> | null | undefined,
  fallback: BroadcastMixerChannel
): BroadcastMixerChannel => ({
  volume: clampNumber(channel?.volume ?? fallback.volume, 0, 1),
  muted: channel?.muted === true
});

const cloneBroadcastMixerProfile = (mixer: BroadcastMixerProfile): BroadcastMixerProfile => ({
  mic: { ...mixer.mic },
  appAudio: { ...mixer.appAudio },
  chatReadout: { ...mixer.chatReadout }
});

const clampNumber = (value: number, min: number, max: number): number => {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.max(min, Math.min(max, value));
};

const normalizeMicEffectNumber = (value: unknown, fallback: number, min: number, max: number): number =>
  clampNumber(typeof value === "number" && Number.isFinite(value) ? value : fallback, min, max);

const normalizeSingleLine = (value: unknown): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

const normalizeDestinationValue = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const normalizeMultiline = (value: unknown): string => (typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "");

const normalizeDateString = (value: unknown): string => {
  const normalized = normalizeSingleLine(value);
  if (!normalized) {
    return "";
  }
  const timestamp = Date.parse(normalized);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : "";
};

export const stripSensitiveProfileData = (profile: StudioProfile): StudioProfile => ({
  ...profile,
  destination: {
    ...profile.destination,
    streamKey: ""
  },
  streamAnnouncement: {
    ...profile.streamAnnouncement,
    discordWebhookUrl: ""
  }
});

export type CustomQualityPreset = QualityProfile;
export const customQualityPresetLimit = 8;
export const customQualityPresetNameMaxLength = 32;

export type SaveCustomQualityPresetFailure =
  "name-empty" | "name-sensitive" | "name-duplicate" | "limit-reached";
export type SaveCustomQualityPresetResult =
  | { ok: true; profile: StudioProfile; preset: CustomQualityPreset }
  | { ok: false; reason: SaveCustomQualityPresetFailure; profile: StudioProfile }; // profile は入力と同一参照

export function sanitizeCustomQualityPresetName(value: unknown): string {
  if (typeof value !== "string") return "";
  const clean = value.normalize("NFC")
    .replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\ud800-\udfff<>]/gu, "")
    .replace(/\s+/gu, " ").trim();
  return Array.from(clean).slice(0, customQualityPresetNameMaxLength).join("").trimEnd();
}

export const isCustomQualityPresetId = (value: unknown): value is string =>
  typeof value === "string" && /^custom-preset-[a-z0-9]{1,16}-[a-z0-9]{1,8}$/.test(value);

const presetNameKey = (name: string) => name.normalize("NFKC").toLowerCase();

function nextPresetId(presets: CustomQualityPreset[], prefix: string) {
  let n = 1;
  while (presets.some(item => item.id === prefix + n.toString(36))) n++;
  return prefix + n.toString(36);
}

export function normalizeCustomQualityPresets(value: unknown): CustomQualityPreset[] {
  if (!Array.isArray(value)) return [];
  const presets: CustomQualityPreset[] = [];
  const usedIds = new Set<string>();
  // Reserve persisted IDs before assigning recovery IDs to earlier entries.
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const name = sanitizeCustomQualityPresetName(item.name);
    if (!name || presets.some(p => presetNameKey(p.name) === presetNameKey(name))) continue;
    const id = isCustomQualityPresetId(item.id) && !usedIds.has(item.id) ? item.id : "";
    if (id) usedIds.add(id);
    presets.push({ ...createCustomQualityProfile(item, qualityProfiles[0]), id, name });
    if (presets.length === customQualityPresetLimit) break;
  }
  let n = 1;
  for (const preset of presets) {
    if (preset.id) continue;
    while (usedIds.has(`custom-preset-recovered-${n}`)) n++;
    preset.id = `custom-preset-recovered-${n++}`;
    usedIds.add(preset.id);
  }
  return presets;
}

export function saveCustomQualityPreset(
  profile: StudioProfile, input: { name: unknown; overwrite?: boolean }, options?: { now?: number }
): SaveCustomQualityPresetResult {
  const name = sanitizeCustomQualityPresetName(input.name);
  const key = profile.destination.streamKey.trim();
  const presets = profile.customQualityPresets;
  if (!name) return { ok: false, reason: "name-empty", profile };
  if (key.length >= 4 && name.includes(key)) return { ok: false, reason: "name-sensitive", profile };
  const existing = presets.find(p => presetNameKey(p.name) === presetNameKey(name));
  if (existing && input.overwrite !== true) return { ok: false, reason: "name-duplicate", profile };
  if (!existing && presets.length >= customQualityPresetLimit) return { ok: false, reason: "limit-reached", profile };
  const now = Math.max(0, Math.round(options?.now ?? Date.now()) || 0);
  const stamp = Number.isFinite(now) ? now.toString(36).slice(0, 16) : "0";
  const id = existing?.id ?? nextPresetId(presets, `custom-preset-${stamp}-`);
  const preset = { ...normalizeQualityProfile(profile.quality), id, name };
  const customQualityPresets = existing ? presets.map(p => p === existing ? preset : p) : [...presets, preset];
  return { ok: true, profile: { ...profile, customQualityPresets }, preset };
}

export function applyCustomQualityPreset(profile: StudioProfile, presetId: string): StudioProfile {
  const preset = profile.customQualityPresets.find(p => p.id === presetId);
  return preset ? { ...profile, quality: normalizeQualityProfile(preset) } : profile;
}

export function deleteCustomQualityPreset(profile: StudioProfile, presetId: string): StudioProfile {
  const customQualityPresets = profile.customQualityPresets.filter(p => p.id !== presetId);
  return customQualityPresets.length === profile.customQualityPresets.length ? profile : { ...profile, customQualityPresets };
}
