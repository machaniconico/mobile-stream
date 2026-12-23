import { createDeviceQualityDiagnosisViewModel } from "../domain/deviceQualityDiagnosisView";
import type { DeviceQualityDiagnosisState } from "../domain/deviceQualityDiagnosis";
import { Fragment, useState, useEffect, useRef } from "react";
import {
  type LiveBitrateProps, createQualityEditorModel, parseVideoBitrateInput, customQualityPresetErrorMessage
} from "../domain/qualitySettingsEditor";
import {
  type SaveCustomQualityPresetFailure, customQualityPresetNameMaxLength,
  saveCustomQualityPreset, applyCustomQualityPreset, deleteCustomQualityPreset
} from "../domain/profiles";
import { Gauge, Megaphone, RectangleHorizontal, RectangleVertical, Settings, ShieldCheck, Trash2 } from "lucide-react";
import { createDiagnosticRedactionSecrets } from "../domain/diagnosticSecrets";
import {
  applyCustomQualitySettings,
  applyDestinationPreset,
  applyQualityOrientation,
  destinationPresets,
  getDestinationPreset,
  getQualityOrientation,
  getQualityResolutionOptions,
  markDestinationCustom,
  matchesQualityPreset,
  qualityFrameRateOptions,
  qualityProfiles,
  qualitySettingsLimits,
  redactStreamKey,
  selectQualityPresetPreservingOrientation,
  serverUrlWithProtocol,
  type AndroidPublisherMode,
  type DestinationPresetId,
  type QualityOrientation, type QualitySettingsUpdate,
  type StudioProfile,
  type StreamProtocol
} from "../domain/profiles";
import type { YouTubeBroadcastTransitionStatus } from "../domain/platformPublishing";
import {
  applyPlatformQualityRecommendation,
  createPlatformQualityRecommendation
} from "../domain/platformQualityRecommendation";
import {
  localizeDisplayStatusMessage,
  localizePlatformPublishingPreflight,
  redactDisplayText,
  localizePlatformQualityRecommendation,
  localizeReadinessIssueMessage
} from "../domain/japaneseDisplayMessages";
import type { PlatformChatOAuthCredentialStore } from "../domain/platformChatOAuth";
import {
  createYouTubeBroadcastTransitionPreflightReport,
  type PlatformPublishingPreflightReport
} from "../domain/platformPublishingPreflight";
import type { PublicLaunchChecklist } from "../domain/publicLaunchChecklist";
import type { ReadinessReport } from "../domain/readiness";
import { createStreamAnnouncementPreview } from "../domain/streamAnnouncement";
import { isValidDiscordWebhookUrl } from "../domain/streamAnnouncementAutoPost";
import type { StreamStatus } from "../domain/streamState";
import type { StreamValidationChecklist } from "../domain/streamValidationChecklist";
import { PanelTitle, ProtocolBadge } from "./ui";

interface LiveSetupScreenProps extends LiveBitrateProps {
  isLive: boolean;
  profile: StudioProfile;
  readiness: ReadinessReport;
  streamStatus: StreamStatus;
  validation: Pick<StreamValidationChecklist, "status" | "recommendedNextStep">;
  publicLaunchChecklist?: PublicLaunchChecklist | null;
  platformChatOAuthCredentials?: PlatformChatOAuthCredentialStore | null;
  locked: boolean;
  platformPublishingStatus: string;
  platformApiOperationLabel: string | null;
  streamAnnouncementAutoPostStatus: string;
  streamAnnouncementWebhookStorageNotice: string;
  deviceQualityDiagnosis?: DeviceQualityDiagnosisState;
  onDeviceQualityDiagnosisRun?(): void;
  onDeviceQualityDiagnosisUndo?(): void;
  onProfileChange(profile: StudioProfile): void;
  onPlatformPublishingApply(): void | Promise<void>;
  onPlatformPublishingStatusRefresh(): void | Promise<void>;
  onYouTubeBroadcastTransition(status: YouTubeBroadcastTransitionStatus): void | Promise<void>;
  onStreamAnnouncementWebhookTest(): void | Promise<void>;
  onClearStreamKey(): void;
}

export const LiveSetupScreen = ({
  profile,
  readiness,
  streamStatus,
  validation,
  publicLaunchChecklist = null,
  platformChatOAuthCredentials = null,
  locked,
  platformPublishingStatus,
  platformApiOperationLabel,
  streamAnnouncementAutoPostStatus,
  streamAnnouncementWebhookStorageNotice,
  liveVideoBitrate = { allowed: false, reason: "not-live" }, liveBitrateError, onLiveVideoBitrateApply,
  deviceQualityDiagnosis,
  onDeviceQualityDiagnosisRun,
  onDeviceQualityDiagnosisUndo,
  onProfileChange,
  isLive,
  onPlatformPublishingApply,
  onPlatformPublishingStatusRefresh,
  onYouTubeBroadcastTransition,
  onStreamAnnouncementWebhookTest,
  onClearStreamKey
}: LiveSetupScreenProps) => {
  const activePreset = getDestinationPreset(profile.destination.presetId) ?? getDestinationPreset("custom-rtmps");
  const canApplyPlatformPublishing = profile.destination.platform === "youtube-live" || profile.destination.platform === "twitch";
  const streamAnnouncementPreview = createStreamAnnouncementPreview({
    profile,
    twitchLogin: platformChatOAuthCredentials?.twitch?.twitchLogin,
    secrets: createDiagnosticRedactionSecrets({
      streamKey: profile.destination.streamKey,
      discordWebhookUrl: profile.streamAnnouncement.discordWebhookUrl,
      platformChatOAuthCredentials
    })
  });
  const webhookUrlPresent = Boolean(profile.streamAnnouncement.discordWebhookUrl.trim());
  const webhookUrlValid = isValidDiscordWebhookUrl(profile.streamAnnouncement.discordWebhookUrl);
  const activeQualityPreset = qualityProfiles.find((quality) => matchesQualityPreset(profile.quality, quality));
  const qualityOrientation = getQualityOrientation(profile.quality);
  const orientedQualityResolutionOptions = getQualityResolutionOptions(qualityOrientation);
  const activeQualityResolution = orientedQualityResolutionOptions.find(
    (resolution) => resolution.width === profile.quality.width && resolution.height === profile.quality.height
  );
  const estimatedUploadKbps = Math.round(
    (profile.quality.videoBitrateKbps + profile.quality.audioBitrateKbps) * 1.25
  );
  const platformQualityRecommendation = localizePlatformQualityRecommendation(createPlatformQualityRecommendation(profile));
  const platformQualityTarget = platformQualityRecommendation.target;
  const youtubeTransitionReport = (transitionStatus: YouTubeBroadcastTransitionStatus) =>
    createYouTubeBroadcastTransitionPreflightReport({
      profile,
      transitionStatus,
      streamStatus,
      validation,
      publicLaunchChecklist,
      platformChatOAuthCredentials
    });

  const updateDestination = (update: Partial<StudioProfile["destination"]>) => {
    if (locked) {
      return;
    }
    onProfileChange({
      ...profile,
      destination: {
        ...profile.destination,
        ...update
      }
    });
  };
  const updatePreset = (presetId: DestinationPresetId) => {
    if (locked) {
      return;
    }
    onProfileChange(applyDestinationPreset(profile, presetId));
  };
  const updateProtocol = (protocol: StreamProtocol) => {
    updateDestination(
      markDestinationCustom(profile.destination, {
        protocol,
        serverUrl: serverUrlWithProtocol(profile.destination.serverUrl, protocol)
      })
    );
  };
  const updateServerUrl = (serverUrl: string) => {
    updateDestination(markDestinationCustom(profile.destination, { serverUrl }));
  };
  const updatePublishing = (update: Partial<StudioProfile["platformPublishing"]>) => {
    if (locked) {
      return;
    }
    onProfileChange({
      ...profile,
      platformPublishing: {
        ...profile.platformPublishing,
        ...update
      }
    });
  };
  const updateStreamAnnouncement = (update: Partial<StudioProfile["streamAnnouncement"]>) => {
    if (locked) {
      return;
    }
    onProfileChange({
      ...profile,
      streamAnnouncement: {
        ...profile.streamAnnouncement,
        ...update
      }
    });
  };
  const updateQuality = (update: QualitySettingsUpdate) => {
    if (locked) {
      return;
    }
    onProfileChange(applyCustomQualitySettings(profile, update));
  };
  const qualityEditor = createQualityEditorModel({
    profile, isLive, liveVideoBitrate, setupLocked: locked
  });
  const { advanced, customPresets, videoBitrate, lockNote } = qualityEditor;
  const diagnosisView = createDeviceQualityDiagnosisViewModel({
    state: deviceQualityDiagnosis ?? { phase: "idle" },
    setupLocked: locked, isLive, canRun: Boolean(onDeviceQualityDiagnosisRun)
  });
  const diagnosisRunButtonRef = useRef<HTMLButtonElement>(null);
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(advanced.expandedByDefault);
  const [presetName, setPresetName] = useState("");
  const [presetFailure, setPresetFailure] = useState<SaveCustomQualityPresetFailure | null>(null);
  const [deletingPreset, setDeletingPreset] = useState<string | null>(null);
  const [bitrateDraft, setBitrateDraft] = useState<string | null>(null);
  const [bitrateFeedback, setBitrateFeedback] = useState<ReturnType<typeof parseVideoBitrateInput> | null>(null);
  const bitrateText = bitrateDraft ?? String(videoBitrate.value);
  const bitrateLocked = qualityEditor.lock.videoBitrate !== "editable" && qualityEditor.lock.videoBitrate !== "live-adjustable";
  const bitrateMessage = bitrateFeedback?.status === "invalid" ? bitrateFeedback.message
    : isLive && liveBitrateError
    ? `適用に失敗しました。現在の設定を維持します。 ${redactDisplayText(liveBitrateError)}`
    : bitrateFeedback?.message;
  useEffect(() => {
    setBitrateDraft(null);
    setBitrateFeedback(null);
    setDeletingPreset(null);
  }, [isLive]);
  useEffect(() => {
    setBitrateDraft(null);
    setBitrateFeedback(previous => previous?.value === videoBitrate.value ? previous : null);
  }, [videoBitrate.value]);
  const acceptBitrate = (value: number) => {
    if (bitrateLocked) return;
    if (isLive) setBitrateDraft(String(value));
    else {
      setBitrateDraft(null);
      if (value !== videoBitrate.value) updateQuality({ videoBitrateKbps: value });
    }
  };
  const finishBitrate = () => {
    if (bitrateLocked || bitrateDraft === null) return;
    const parsed = parseVideoBitrateInput(bitrateText, videoBitrate.value);
    setBitrateFeedback(parsed);
    if (parsed.status === "invalid") return;
    acceptBitrate(parsed.value);
  };
  const applyLiveBitrate = () => {
    if (qualityEditor.lock.videoBitrate !== "live-adjustable") return;
    const parsed = parseVideoBitrateInput(bitrateText, videoBitrate.value);
    if (parsed.status === "invalid" || parsed.status === "empty") {
      setBitrateFeedback(parsed);
      return;
    }
    onLiveVideoBitrateApply(parsed.value);
  };
  const editPresetName = (text: string) => {
    setPresetName(Array.from(text).slice(0, customQualityPresetNameMaxLength).join(""));
    setPresetFailure(null);
  };
  const savePreset = () => {
    if (qualityEditor.lock.settings !== "editable") return;
    const result = saveCustomQualityPreset(profile, { name: presetName, overwrite: presetFailure === "name-duplicate" });
    if (!result.ok) return setPresetFailure(result.reason);
    onProfileChange(result.profile);
    editPresetName("");
  };
  const encoderGroups = [
    ["keyframeIntervalSec", "キーフレーム間隔", advanced.keyframeInterval],
    ["videoProfile", "映像プロファイル", advanced.videoProfile],
    ["bitrateMode", "レート制御", advanced.bitrateMode],
    ["audioSampleRateHz", "音声サンプルレート", advanced.audioSampleRate],
    ["audioChannels", "音声チャンネル", advanced.audioChannels]
  ] as const;
  const bitrateControls = (
    <div className="quality-bitrate">
      <label className="field quality-range-field">
        <span>
          映像ビットレート
          <output>{profile.quality.videoBitrateKbps} kbps</output>
        </span>
        <input
          type="range" disabled={bitrateLocked}
          min={qualitySettingsLimits.videoBitrateKbps.min}
          max={qualitySettingsLimits.videoBitrateKbps.max}
          step={qualitySettingsLimits.videoBitrateKbps.step}
          value={parseVideoBitrateInput(bitrateText, videoBitrate.value).value}
          onChange={event => { setBitrateFeedback(null); acceptBitrate(Number(event.target.value)); }}
        />
      </label>

      <label className="field">映像ビットレート (kbps)
        <input inputMode="numeric" value={bitrateText} disabled={bitrateLocked}
          aria-invalid={bitrateFeedback?.status === "invalid" || !!(isLive && liveBitrateError)}
          aria-describedby="bitrate-message"
          onChange={event => { setBitrateDraft(event.target.value); setBitrateFeedback(null); }}
          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }}
          onBlur={finishBitrate} />
      </label>
      <small id="bitrate-message" role="status">{bitrateMessage}</small>
      {videoBitrate.liveNote && <small>{videoBitrate.liveNote}</small>}
      {isLive && <button className="secondary-action" type="button" disabled={bitrateLocked}
        onClick={applyLiveBitrate}>適用</button>}
    </div>
  );
  const updateQualityOrientation = (orientation: QualityOrientation) => {
    if (locked) {
      return;
    }
    onProfileChange(applyQualityOrientation(profile, orientation));
  };
  const updateAndroidPublisherMode = (androidPublisherMode: AndroidPublisherMode) => {
    if (locked) {
      return;
    }
    onProfileChange({
      ...profile,
      androidPublisherMode
    });
  };

  return (
    <section className="control-panel">
      <PanelTitle icon={<Settings size={18} />} title="配信設定" />
      <label className="field">
        <span>配信先</span>
        <select
          value={profile.destination.presetId}
          disabled={locked}
          onChange={(event) => updatePreset(event.target.value as DestinationPresetId)}
        >
          {destinationPresets.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.name}
            </option>
          ))}
        </select>
      </label>

      <div className="protocol-row" role="group" aria-label="配信プロトコル">
        {(["rtmp", "rtmps"] as StreamProtocol[]).map((protocol) => (
          <button
            key={protocol}
            className={`segmented-button ${profile.destination.protocol === protocol ? "active" : ""}`}
            type="button"
            disabled={locked}
            onClick={() => updateProtocol(protocol)}
          >
            <ProtocolBadge protocol={protocol} />
          </button>
        ))}
      </div>

      <label className="field">
        <span>サーバーURL</span>
        <input
          value={profile.destination.serverUrl}
          disabled={locked}
          onChange={(event) => updateServerUrl(event.target.value)}
        />
      </label>

      <label className="field">
        <span>{activePreset?.streamKeyLabel ?? "ストリームキー"}</span>
        <input
          value={profile.destination.streamKey}
          type="password"
          autoComplete="off"
          disabled={locked}
          onChange={(event) => updateDestination({ streamKey: event.target.value })}
        />
      </label>
      <div className="secret-tools">
        <span>{profile.destination.streamKey ? `保存済み: ${redactStreamKey(profile.destination.streamKey)}` : "ストリームキー未保存"}</span>
        <button
          className="danger-action compact-action"
          type="button"
          disabled={locked || !profile.destination.streamKey}
          onClick={onClearStreamKey}
        >
          <Trash2 size={15} />
          キーを消去
        </button>
      </div>

      <label className="field">
        <span>配信タイトル</span>
        <input
          value={profile.platformPublishing.title}
          maxLength={100}
          disabled={locked}
          onChange={(event) => updatePublishing({ title: event.target.value })}
        />
      </label>
      <label className="field">
        <span>説明</span>
        <textarea
          value={profile.platformPublishing.description}
          maxLength={5000}
          disabled={locked}
          rows={3}
          onChange={(event) => updatePublishing({ description: event.target.value })}
        />
      </label>
      <label className="field">
        <span>告知テンプレート</span>
        <textarea
          value={profile.streamAnnouncement.template}
          maxLength={500}
          disabled={locked}
          rows={3}
          onChange={(event) => updateStreamAnnouncement({ template: event.target.value })}
        />
      </label>
      <label className="check-row">
        <input
          type="checkbox"
          checked={profile.streamAnnouncement.promptAfterGoLive}
          disabled={locked}
          onChange={(event) => updateStreamAnnouncement({ promptAfterGoLive: event.target.checked })}
        />
        <span>配信開始後に告知を確認する</span>
      </label>
      <label className="check-row">
        <input
          type="checkbox"
          checked={profile.streamAnnouncement.autoPostEnabled}
          disabled={locked}
          onChange={(event) => updateStreamAnnouncement({ autoPostEnabled: event.target.checked })}
        />
        <span>配信先でライブになったらDiscordへ自動投稿</span>
      </label>
      <label className="field">
        <span>Discord Webhook URL</span>
        <div className="secret-input-row">
          <input
            type="password"
            value={profile.streamAnnouncement.discordWebhookUrl}
            disabled={locked}
            autoComplete="off"
            placeholder="https://discord.com/api/webhooks/{id}/{token}"
            onChange={(event) => updateStreamAnnouncement({ discordWebhookUrl: event.target.value })}
          />
          <button
            className="icon-button"
            type="button"
            disabled={locked || !webhookUrlPresent}
            title="Discord Webhook URLを消去"
            aria-label="Discord Webhook URLを消去"
            onClick={() => updateStreamAnnouncement({ discordWebhookUrl: "" })}
          >
            <Trash2 size={16} />
          </button>
        </div>
      </label>
      <div className="stream-announcement-webhook-row">
        <span>{webhookUrlPresent ? (webhookUrlValid ? "Discord Webhook設定済み" : "Discord Webhook URLの形式が正しくありません") : "Discord Webhook未設定"}</span>
        <button
          className="secondary-action compact-action"
          type="button"
          disabled={locked || !webhookUrlPresent || !streamAnnouncementPreview.text}
          onClick={() => void onStreamAnnouncementWebhookTest()}
        >
          <Megaphone size={16} />
          <span>テスト投稿</span>
        </button>
      </div>
      <p className="field-note">{streamAnnouncementWebhookStorageNotice}</p>
      {streamAnnouncementAutoPostStatus ? (
        <div className="stream-announcement-status" role="status">
          {streamAnnouncementAutoPostStatus}
        </div>
      ) : null}
      <div className="stream-announcement-preview">
        <span>告知プレビュー</span>
        <p>{streamAnnouncementPreview.text}</p>
        {streamAnnouncementPreview.sensitiveValueRemoved ? (
          <strong>機密情報を自動伏字済み</strong>
        ) : null}
        {streamAnnouncementPreview.truncated ? (
          <strong>Discord文字数上限に合わせて短縮済み</strong>
        ) : null}
      </div>

      {profile.destination.platform === "youtube-live" ? (
        <>
          <label className="field">
            <span>YouTube公開設定</span>
            <select
              value={profile.platformPublishing.privacyStatus}
              disabled={locked}
              onChange={(event) =>
                updatePublishing({ privacyStatus: event.target.value as StudioProfile["platformPublishing"]["privacyStatus"] })
              }
            >
              <option value="private">非公開</option>
              <option value="unlisted">限定公開</option>
              <option value="public">公開</option>
            </select>
          </label>
          <label className="field">
            <span>開始までの時間(分)</span>
            <input
              type="number"
              min={1}
              max={10080}
              value={profile.platformPublishing.scheduledStartMinutesFromNow}
              disabled={locked}
              onChange={(event) => updatePublishing({ scheduledStartMinutesFromNow: Number(event.target.value) })}
            />
          </label>
          <div className="monitor-row">
            <button
              className={`segmented-button ${profile.platformPublishing.enableAutoStart ? "active" : ""}`}
              type="button"
              disabled={locked}
              onClick={() => updatePublishing({ enableAutoStart: !profile.platformPublishing.enableAutoStart })}
            >
              自動開始
            </button>
            <button
              className={`segmented-button ${profile.platformPublishing.enableAutoStop ? "active" : ""}`}
              type="button"
              disabled={locked}
              onClick={() => updatePublishing({ enableAutoStop: !profile.platformPublishing.enableAutoStop })}
            >
              自動終了
            </button>
          </div>
          <div className="monitor-row">
            <button
              className={`segmented-button ${profile.platformPublishing.madeForKids ? "active" : ""}`}
              type="button"
              disabled={locked}
              onClick={() => updatePublishing({ madeForKids: !profile.platformPublishing.madeForKids })}
            >
              子ども向け
            </button>
            <span className="platform-resource-id">
              {profile.platformPublishing.youtubeBroadcastStatus ||
                profile.platformPublishing.youtubeBroadcastId ||
                profile.platformPublishing.youtubeStreamId ||
                "YouTubeリソースIDなし"}
            </span>
          </div>
          <div className="platform-status-grid">
            <span>配信枠 {profile.platformPublishing.youtubeBroadcastStatus || "不明"}</span>
            <span>
              紐付け {profile.platformPublishing.youtubeBroadcastBoundStreamId || "不明"} / アプリ{" "}
              {profile.platformPublishing.youtubeStreamId || "不明"}
            </span>
            <span>
              公開設定 {profile.platformPublishing.youtubeBroadcastPrivacyStatus || "不明"} / アプリ{" "}
              {profile.platformPublishing.privacyStatus}
            </span>
            <span>ストリーム {profile.platformPublishing.youtubeStreamStatus || "不明"}</span>
            <span>ヘルス {profile.platformPublishing.youtubeStreamHealthStatus || "不明"}</span>
            <span>最終確認 {formatStatusCheckedAt(profile.platformPublishing.youtubeStatusCheckedAt)}</span>
          </div>
          {profile.platformPublishing.youtubeStreamHealthIssues.length > 0 ? (
            <div className="youtube-health-list">
              {profile.platformPublishing.youtubeStreamHealthIssues.map((issue) => (
                <span key={issue}>{issue}</span>
              ))}
            </div>
          ) : null}
          <button
            className="secondary-action compact-action platform-wide-action"
            type="button"
            disabled={locked || !profile.platformPublishing.youtubeBroadcastId}
            onClick={onPlatformPublishingStatusRefresh}
          >
            Refresh Status
          </button>
          <div className="broadcast-transition-row">
            {(["testing", "live", "complete"] as YouTubeBroadcastTransitionStatus[]).map((broadcastStatus) => {
              const report = localizePlatformPublishingPreflight(youtubeTransitionReport(broadcastStatus));
              return (
                <button
                  key={broadcastStatus}
                  className={`segmented-button ${report.status}`}
                  type="button"
                  title={report.primaryAction}
                  disabled={locked || !report.canProceed}
                  onClick={() => onYouTubeBroadcastTransition(broadcastStatus)}
                >
                  {broadcastStatus === "testing" ? "テスト" : broadcastStatus === "live" ? "ライブ" : "終了"}
                </button>
              );
            })}
          </div>
          <YouTubeTransitionPreflightList
            reports={(["testing", "live", "complete"] as YouTubeBroadcastTransitionStatus[]).map((transitionStatus) => ({
              transitionStatus,
              report: youtubeTransitionReport(transitionStatus)
            }))}
          />
        </>
      ) : null}

      {profile.destination.platform === "twitch" ? (
        <>
          <label className="field">
            <span>Twitchカテゴリ</span>
            <input
              value={profile.platformPublishing.twitchCategory}
              disabled={locked}
              onChange={(event) => updatePublishing({ twitchCategory: event.target.value, twitchCategoryId: "" })}
            />
          </label>
          <label className="field">
            <span>TwitchカテゴリID</span>
            <input
              value={profile.platformPublishing.twitchCategoryId}
              disabled={locked}
              onChange={(event) => updatePublishing({ twitchCategoryId: event.target.value })}
            />
          </label>
          <label className="field">
            <span>Twitch言語</span>
            <input
              value={profile.platformPublishing.twitchLanguage}
              maxLength={12}
              disabled={locked}
              onChange={(event) => updatePublishing({ twitchLanguage: event.target.value })}
            />
          </label>
          <div className="platform-status-grid">
            <span>状態 {profile.platformPublishing.twitchLiveStatus || "不明"}</span>
            <span>
              タイトル {profile.platformPublishing.twitchChannelTitle || "不明"} / アプリ{" "}
              {profile.platformPublishing.title || "不明"}
            </span>
            <span>
              カテゴリ {profile.platformPublishing.twitchChannelCategory || "不明"}{" "}
              {profile.platformPublishing.twitchChannelCategoryId
                ? `(${profile.platformPublishing.twitchChannelCategoryId})`
                : "(IDなし)"}{" "}
              / アプリ {profile.platformPublishing.twitchCategory || "不明"}{" "}
              {profile.platformPublishing.twitchCategoryId ? `(${profile.platformPublishing.twitchCategoryId})` : "(IDなし)"}
            </span>
            <span>
              言語 {profile.platformPublishing.twitchChannelLanguage || "不明"} / アプリ{" "}
              {profile.platformPublishing.twitchLanguage || "不明"}
            </span>
            <span>視聴者数 {profile.platformPublishing.twitchViewerCount.toLocaleString()}</span>
            <span>開始 {profile.platformPublishing.twitchStartedAt || "オフライン"}</span>
            <span>最終確認 {formatStatusCheckedAt(profile.platformPublishing.twitchStatusCheckedAt)}</span>
          </div>
          <button
            className="secondary-action compact-action platform-wide-action"
            type="button"
            disabled={locked}
            onClick={onPlatformPublishingStatusRefresh}
          >
            Refresh Status
          </button>
        </>
      ) : null}

      <div className="secret-tools">
        <span>
          {platformApiOperationLabel
            ? `${platformApiOperationLabel}を実行中。${localizeDisplayStatusMessage(platformPublishingStatus)}`
            : localizeDisplayStatusMessage(platformPublishingStatus)}
        </span>
        <button
          className="secondary-action compact-action"
          type="button"
          disabled={locked || !canApplyPlatformPublishing}
          onClick={onPlatformPublishingApply}
        >
          {profile.destination.platform === "youtube-live" ? "配信枠を作成" : "配信情報を更新"}
        </button>
      </div>

      <label className="field">
        <span>画質プリセット</span>
        <select
          value={activeQualityPreset?.id ?? "quality-custom"}
          disabled={locked}
          onChange={(event) => {
            const quality = qualityProfiles.find((item) => item.id === event.target.value);
            if (quality) {
              onProfileChange({
                ...profile,
                quality: selectQualityPresetPreservingOrientation(profile.quality, quality)
              });
            }
          }}
        >
          {!activeQualityPreset ? <option value="quality-custom">カスタム</option> : null}
          {qualityProfiles.map((quality) => {
            const appliedQuality = selectQualityPresetPreservingOrientation(profile.quality, quality);
            return (
              <option key={quality.id} value={quality.id}>
                {quality.name} ({appliedQuality.width}x{appliedQuality.height})
              </option>
            );
          })}
        </select>
      </label>

      <section className="device-quality-diagnosis" aria-busy={diagnosisView.busy}>
        <h3>{diagnosisView.title}</h3>
        <p role={diagnosisView.statusTone === "error" ? "alert" : "status"} aria-live="polite"
          data-tone={diagnosisView.statusTone}>{keepSeparatorsAttached(diagnosisView.statusText)}</p>
        {diagnosisView.lockNote && <p>{diagnosisView.lockNote}</p>}
        <button ref={diagnosisRunButtonRef} className="secondary-action device-quality-diagnosis-run" type="button"
          disabled={diagnosisView.buttonDisabled}
          onClick={() => onDeviceQualityDiagnosisRun?.()}>{diagnosisView.buttonLabel}</button>
        {diagnosisView.tierText && (
          <div className="device-quality-diagnosis-result">
            <strong>{diagnosisView.tierText}</strong>
            {diagnosisView.recommendationText &&
              <strong>{keepSeparatorsAttached(diagnosisView.recommendationText)}</strong>}
            {[diagnosisView.capabilityText, diagnosisView.encoderText, diagnosisView.policyNote, diagnosisView.hintText]
              .map(note => note && <p key={note}>{keepSeparatorsAttached(note)}</p>)}
            {diagnosisView.reasons.length > 0 && (
              <ul>{diagnosisView.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
            )}
          </div>
        )}
        {diagnosisView.canUndo && deviceQualityDiagnosis?.phase === "completed" &&
          profile.quality === deviceQualityDiagnosis.result.quality && onDeviceQualityDiagnosisUndo && (
          <button className="secondary-action device-quality-diagnosis-undo" type="button" onClick={() => {
            onDeviceQualityDiagnosisUndo();
            diagnosisRunButtonRef.current?.focus();
          }}>
            {diagnosisView.undoLabel}
          </button>
        )}
      </section>

      {lockNote && <p className="quality-note">{lockNote}</p>}
      <fieldset className="quality-custom-settings quality-custom-presets" disabled={locked}>
        <legend>カスタムプリセット {customPresets.count} / {customPresets.limit}</legend>
        {customPresets.items.map(item => (
          <div className="quality-preset-row" key={item.id}>
            <button type="button" className={`segmented-button ${item.selected ? "active" : ""}`}
              aria-label={item.accessibilityLabel} aria-pressed={item.selected}
              onClick={() => onProfileChange(applyCustomQualityPreset(profile, item.id))}>
              {item.name}<small>{item.summary}</small>
            </button>
            {deletingPreset === item.id ? (
              <div className="quality-preset-actions">
                <button type="button" className="danger-action" onClick={() => {
                  onProfileChange(deleteCustomQualityPreset(profile, item.id));
                  setDeletingPreset(null);
                  setPresetFailure(null);
                }}>削除する</button>
                <button type="button" className="secondary-action" onClick={() => setDeletingPreset(null)}>キャンセル</button>
              </div>
            ) : <button type="button" className="secondary-action" aria-label={`${item.name}を削除`}
              onClick={() => setDeletingPreset(item.id)}>削除</button>}
          </div>
        ))}
        <label className="field">プリセット名
          <input value={presetName} onChange={e => editPresetName(e.target.value)}
            aria-invalid={!!presetFailure} aria-describedby="preset-error" autoComplete="off" />
        </label>
        <button type="button" className="secondary-action" onClick={savePreset}>
          {presetFailure === "name-duplicate" ? "上書き保存" : "現在の設定を保存"}
        </button>
        <small id="preset-error" role="status">{presetFailure && customQualityPresetErrorMessage(presetFailure)}</small>
      </fieldset>

      <fieldset className="quality-custom-settings" disabled={locked}>
        <legend>カスタム画質</legend>
        <div className="quality-orientation-control">
          <span>画面の向き</span>
          <div className="quality-orientation-buttons" role="radiogroup" aria-label="配信画面の向き">
            <button
              className={`segmented-button ${qualityOrientation === "landscape" ? "active" : ""}`}
              type="button"
              role="radio"
              aria-checked={qualityOrientation === "landscape"}
              onClick={() => updateQualityOrientation("landscape")}
            >
              <RectangleHorizontal size={16} />
              横画面
            </button>
            <button
              className={`segmented-button ${qualityOrientation === "portrait" ? "active" : ""}`}
              type="button"
              role="radio"
              aria-checked={qualityOrientation === "portrait"}
              onClick={() => updateQualityOrientation("portrait")}
            >
              <RectangleVertical size={16} />
              縦画面
            </button>
          </div>
        </div>
        <div className="quality-custom-grid">
          <label className="field">
            <span>解像度</span>
            <select
              value={activeQualityResolution?.id ?? "current"}
              onChange={(event) => {
                const resolution = orientedQualityResolutionOptions.find((item) => item.id === event.target.value);
                if (resolution) {
                  updateQuality({ width: resolution.width, height: resolution.height });
                }
              }}
            >
              {!activeQualityResolution ? (
                <option value="current">
                  {profile.quality.width}x{profile.quality.height}
                </option>
              ) : null}
              {orientedQualityResolutionOptions.map((resolution) => (
                <option key={resolution.id} value={resolution.id}>
                  {resolution.label} ({resolution.width}x{resolution.height})
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>フレームレート</span>
            <select
              value={profile.quality.fps}
              onChange={(event) =>
                updateQuality({ fps: Number(event.target.value) as StudioProfile["quality"]["fps"] })
              }
            >
              {qualityFrameRateOptions.map((fps) => (
                <option key={fps} value={fps}>
                  {fps} fps
                </option>
              ))}
            </select>
          </label>

          {!isLive && bitrateControls}
          <label className="field quality-range-field">
            <span>
              音声ビットレート
              <output>{profile.quality.audioBitrateKbps} kbps</output>
            </span>
            <input
              type="range"
              min={qualitySettingsLimits.audioBitrateKbps.min}
              max={qualitySettingsLimits.audioBitrateKbps.max}
              step={qualitySettingsLimits.audioBitrateKbps.step}
              value={profile.quality.audioBitrateKbps}
              onChange={(event) => updateQuality({ audioBitrateKbps: Number(event.target.value) })}
            />
          </label>
        </div>
      </fieldset>

      {isLive && bitrateControls}
      <div className="quality-advanced-settings">
        <button type="button" className="secondary-action" aria-expanded={advancedOpen}
          aria-controls="encoder-options" onClick={() => setAdvancedOpen(!advancedOpen)}>
          詳細設定 {advancedOpen ? "閉じる" : "開く"}
          {advanced.customized && <strong>変更 {advanced.customizedCount} 件</strong>}
          <small>
            {advanced.summary.split(" / ").map((part, index, parts) => (
              <Fragment key={index}>
                {index > 0 && " "}
                <span>{index < parts.length - 1 ? `${part} /` : part}</span>
              </Fragment>
            ))}
          </small>
        </button>
        <div id="encoder-options" hidden={!advancedOpen}>
          {advanced.pendingNativeNotice && <p className="quality-note">{advanced.pendingNativeNotice}</p>}
          {encoderGroups.map(([key, label, options]) => (
            <label className="field" key={key}>{label}
              <select disabled={locked} value={options.find(option => option.selected)?.value}
                onChange={event => updateQuality({ [key]: options[event.target.selectedIndex].value })}>
                {options.map(option => <option key={option.value} value={option.value} disabled={option.disabled}>
                  {option.label}
                </option>)}
              </select>
            </label>
          ))}
        </div>
      </div>
      <div className="quality-readout" aria-live="polite">
        <span>
          <small>出力</small>
          <strong>{profile.quality.width}x{profile.quality.height}</strong>
        </span>
        <span>
          <small>フレームレート</small>
          <strong>{profile.quality.fps} fps</strong>
        </span>
        <span>
          <small>映像</small>
          <strong>{profile.quality.videoBitrateKbps} kbps</strong>
        </span>
        <span>
          <small>音声</small>
          <strong>{profile.quality.audioBitrateKbps} kbps</strong>
        </span>
        <span>
          <small>推奨上り帯域</small>
          <strong>{estimatedUploadKbps} kbps</strong>
        </span>
      </div>

      {platformQualityTarget ? (
        <section
          className={`platform-quality-recommendation ${platformQualityRecommendation.status}`}
          aria-label={`${platformQualityRecommendation.platformLabel}の画質推奨設定`}
          aria-live="polite"
        >
          <div className="platform-quality-header">
            <span>{platformQualityRecommendation.platformLabel}の推奨設定</span>
            <strong>{platformQualityRecommendation.status === "matched" ? "適用済み" : "要調整"}</strong>
          </div>
          <div className="platform-quality-target">
            <span>{platformQualityTarget.width}x{platformQualityTarget.height}</span>
            <span>{platformQualityTarget.fps} fps</span>
            <span>映像 {platformQualityTarget.videoBitrateKbps} kbps</span>
            <span>音声 {platformQualityTarget.audioBitrateKbps} kbps</span>
            <span>上り帯域 {platformQualityRecommendation.estimatedUploadKbps} kbps</span>
          </div>
          <small>{platformQualityRecommendation.sourceLabel}</small>
          <p>{platformQualityRecommendation.summary}</p>
          {platformQualityRecommendation.changes.length > 0 ? (
            <div className="platform-quality-changes">
              {platformQualityRecommendation.changes.map((change) => (
                <span key={change}>{change}</span>
              ))}
            </div>
          ) : null}
          <button
            className="secondary-action platform-quality-action"
            type="button"
            disabled={locked || platformQualityRecommendation.status === "matched"}
            onClick={() => onProfileChange(applyPlatformQualityRecommendation(profile))}
          >
            <Gauge size={15} />
            {platformQualityRecommendation.status === "matched"
              ? `${platformQualityRecommendation.platformLabel}の推奨設定を適用済み`
              : `${platformQualityRecommendation.platformLabel}の推奨設定を適用`}
          </button>
        </section>
      ) : null}

      <div className="segmented-control">
        <button
          className={`segmented-button ${profile.androidPublisherMode !== "mediacodec" ? "active" : ""}`}
          type="button"
          disabled={locked}
          onClick={() => updateAndroidPublisherMode("rootencoder")}
        >
          RootEncoder
        </button>
        <button
          className={`segmented-button ${profile.androidPublisherMode === "mediacodec" ? "active" : ""}`}
          type="button"
          disabled={locked}
          onClick={() => updateAndroidPublisherMode("mediacodec")}
        >
          MediaCodec
        </button>
      </div>

      <div className={`readiness-card ${readiness.canStart ? "ready" : "blocked"}`}>
        <div className="readiness-card-header">
          <ShieldCheck size={16} />
          <span>{readiness.canStart ? "配信開始前チェック: 問題なし" : "配信開始前チェック: 要確認"}</span>
        </div>
        <div className="readiness-list">
          {readiness.issues.length === 0 ? (
            <span className="readiness-empty">配信開始を妨げる問題は見つかりませんでした</span>
          ) : (
            readiness.issues.map((issue) => (
              <span key={issue.code} className={`readiness-issue ${issue.severity}`}>
                {localizeReadinessIssueMessage(issue)}
              </span>
            ))
          )}
        </div>
      </div>
    </section>
  );
};

const YouTubeTransitionPreflightList = ({
  reports
}: {
  reports: Array<{
    transitionStatus: YouTubeBroadcastTransitionStatus;
    report: PlatformPublishingPreflightReport;
  }>;
}) => (
  <div className="youtube-transition-preflights">
    {reports
      .map((entry) => ({ ...entry, report: localizePlatformPublishingPreflight(entry.report) }))
      .map(({ transitionStatus, report }) => (
      <span key={transitionStatus} className={`youtube-transition-preflight ${report.status}`}>
        {transitionStatus === "testing" ? "テスト" : transitionStatus === "live" ? "ライブ" : "終了"}:{" "}
        {report.issues[0]?.message ?? report.summary}
      </span>
    ))}
  </div>
);

// Non-breaking space keeps "/" from starting a line and numbers from splitting off their units.
const keepSeparatorsAttached = (text: string): string =>
  text.replace(/ \/ /g, "\u00a0/ ").replace(/(\d) (kbps|kHz|GB|fps)/g, "$1\u00a0$2");

const formatStatusCheckedAt = (value: string): string => {
  if (!value) {
    return "未確認";
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    return "日時が不正";
  }
  return new Date(timestamp).toLocaleString();
};
