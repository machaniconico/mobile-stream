import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  localizeDiagnosticCheck,
  localizeDiagnosticSummary,
  localizeDisplayStatusMessage,
  localizeFaceTrackingText,
  localizePlatformPublishingPreflight,
  localizePlatformPublishingPreflightBlockMessage,
  localizePlatformPublishingPreflightIssue,
  localizePlatformQualityRecommendation,
  localizePreflightIssue,
  localizePreflightPrimaryAction,
  localizePreflightSummary,
  localizeQualityAdvisor,
  localizeQualityIncidentSummary,
  localizeReadinessIssueMessage,
  localizeStreamStartPreflight,
  localizeStreamStartPreflightBlockMessage,
  qualityAdvisorActionLabel,
  redactDisplayText
} from "./japaneseDisplayMessages";
import { createPlatformQualityRecommendation } from "./platformQualityRecommendation";
import {
  createYouTubeBroadcastTransitionPreflightReport,
  formatPlatformPublishingPreflightBlockMessage
} from "./platformPublishingPreflight";
import { YOUTUBE_LIVE_MANAGE_SCOPE, type PlatformChatOAuthCredential } from "./platformChatOAuth";
import { applyDestinationPreset, createDefaultStudioProfile, type QualityProfile, type StudioProfile } from "./profiles";
import { createReadinessReport, type ReadinessIssue } from "./readiness";
import { createDefaultScene, createSource, addSource, setVisibility } from "./scene";
import { createEvidenceHistoryPersistence, createEvidencePersistenceSnapshot } from "./evidencePersistence";
import { createStreamDiagnostics } from "./streamDiagnostics";
import { createStreamHealthSample, summarizeStreamHealthHistory, type StreamHealthSample } from "./streamHealthHistory";
import { createStreamQualityAdvisor, type StreamQualityAdvisorAction } from "./streamQualityAdvisor";
import { createStreamQualityIncidents } from "./streamQualityIncidents";
import { createStreamRecoveryStatus } from "./streamRecovery";
import { createStreamStartPreflightReport, formatStreamStartPreflightBlockMessage } from "./streamStartPreflight";
import { assessPlatformPublishingFreshness } from "./platformPublishingFreshness";
import { createPublicLaunchChecklist, formatPublicLaunchChecklistBlockMessage } from "./publicLaunchChecklist";
import { createFailedStreamOperation } from "./streamOperation";
import { initialStreamState, type StreamHealth } from "./streamState";

const japanese = /[぀-ヿ㐀-鿿]/;
const emDash = /[—–]/;

const expectCleanJapanese = (text: string, context = text) => {
  expect(text.trim().length, `empty: ${context}`).toBeGreaterThan(0);
  expect(text, `no Japanese: ${context}`).toMatch(japanese);
  expect(text, `dash: ${context}`).not.toMatch(emDash);
  expect(text, `placeholder: ${context}`).not.toMatch(/\$\{|undefined|NaN|\[object|null\b/);
};

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === "object") {
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
};

const readSource = (name: string): string => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");

const codesIn = (source: string): string[] => [...source.matchAll(/code:\s*"([a-z0-9-]+)"/g)].map((match) => match[1] as string);

const issue = (code: string, message: string, severity: ReadinessIssue["severity"] = "warning"): ReadinessIssue => ({
  code,
  severity,
  field: "scene",
  message
});

const validProfile = (): StudioProfile => ({
  ...createDefaultStudioProfile(),
  androidPublisherMode: "mediacodec",
  destination: {
    ...createDefaultStudioProfile().destination,
    serverUrl: "rtmps://live.example-stream.test/app",
    streamKey: "dummy-stream-value"
  }
});

describe("localizeReadinessIssueMessage", () => {
  it("covers every code defined by readiness and its upstream issue sources", () => {
    const staticCodes = [
      ...codesIn(readSource("readiness.ts")),
      ...codesIn(readSource("platformQualityRecommendation.ts"))
    ];
    const sceneCodes = [...codesIn(readSource("live2dModel.ts")), ...codesIn(readSource("vrmModel.ts"))].map(
      (code) => `scene-${code}`
    );
    const coverageCodes = ["empty", "no-screen-capture", "preview-only-overlays", "native-overlays", "screen-only"].map(
      (coverage) => `scene-native-composition-${coverage}`
    );
    const dynamicReadinessCodes = ["face-tracking-not-production-ready"];
    const codes = [...new Set([...staticCodes, ...sceneCodes, ...coverageCodes, ...dynamicReadinessCodes])].filter(
      (code) => !code.startsWith("scene-live2d-model-json-") || code.length > 0
    );

    expect(codes.length).toBeGreaterThan(80);
    for (const code of codes) {
      const original = "English fallback text.";
      const localized = localizeReadinessIssueMessage(issue(code, original));
      expectCleanJapanese(localized, code);
      expect(localized, code).not.toBe(original);
    }
  });

  it("localizes every message the default readiness report actually produces", () => {
    const report = createReadinessReport(createDefaultScene(), createDefaultStudioProfile());
    expect(report.issues.length).toBeGreaterThan(0);
    for (const item of report.issues) {
      expectCleanJapanese(localizeReadinessIssueMessage(item), item.code);
    }
  });

  it("keeps dynamic values from the original message", () => {
    expect(
      localizeReadinessIssueMessage(
        issue("protocol-mismatch", "Protocol selector is RTMPS, but the URL is RTMP.", "error")
      )
    ).toBe("プロトコルの設定は RTMPS ですが、URL は RTMP です。");
    expect(
      localizeReadinessIssueMessage(
        issue("quality-video-bitrate", "Video bitrate must stay between 900 and 12000 kbps.", "error")
      )
    ).toContain("900 kbps 以上 12000 kbps 以下");
    expect(
      localizeReadinessIssueMessage(issue("quality-audio-bitrate", "Audio bitrate must stay between 64 and 320 kbps.", "error"))
    ).toContain("64 kbps 以上 320 kbps 以下");
    expect(
      localizeReadinessIssueMessage(issue("quality-high-frame-rate-bitrate", "50/60 fps streams usually need at least 4500 kbps."))
    ).toContain("4500 kbps");
    expect(
      localizeReadinessIssueMessage(
        issue(
          "scene-complexity-total-source-count",
          "30 scene sources are configured. Keep mobile production scenes at 24 sources or fewer unless physical validation proves the target devices remain stable."
        )
      )
    ).toMatch(/30 件.*24 件/);
    expect(
      localizeReadinessIssueMessage(
        issue("scene-chat-overlay-background-opaque", "Main chat, Sub chat uses a non-transparent chat background that can cover gameplay or avatar overlays.")
      )
    ).toMatch(/^Main chat, Sub chat のコメント背景/);
    expect(
      localizeReadinessIssueMessage(
        issue("scene-vrm-model-missing", "Avatar A has no VRM/GLB model URI.")
      )
    ).toMatch(/^Avatar A に VRM\/GLB/);
    expect(
      localizeReadinessIssueMessage(
        issue("scene-vrm-mesh-primitive-budget", "VRM model has 42 mesh primitives; reduce mesh splits/material slots before mobile physical validation.")
      )
    ).toBe("VRM モデルのメッシュプリミティブが 42 個。モバイルの実機検証の前に、メッシュ分割とマテリアルスロットを減らしてください。");
    expect(
      localizeReadinessIssueMessage(
        issue("scene-live2d-model3-reference-extension", 'Texture reference "a.bmp" should end with .png or .jpg.')
      )
    ).toContain('"a.bmp"');
    expect(
      localizeReadinessIssueMessage(
        issue("scene-live2d-model3-unsafe-reference", 'Motion reference "../x.json" must not traverse outside the model package.')
      )
    ).toBe('モーション の参照 "../x.json" はモデルパッケージの外を指せません。');
  });

  it("falls back to the original message for unknown codes without throwing", () => {
    expect(localizeReadinessIssueMessage(issue("brand-new-code", "Something changed."))).toBe("Something changed.");
    expect(localizeReadinessIssueMessage(issue("", ""))).toBe("");
  });

  it("tolerates messages that no longer match the expected English patterns", () => {
    for (const code of ["protocol-mismatch", "scene-complexity-visible-source-count", "scene-vrm-texture-budget"]) {
      expectCleanJapanese(localizeReadinessIssueMessage(issue(code, "unexpected wording")), code);
    }
  });

  it("does not mutate frozen input", () => {
    const frozen = deepFreeze(issue("protocol-mismatch", "Protocol selector is RTMPS, but the URL is RTMP."));
    expect(() => localizeReadinessIssueMessage(frozen)).not.toThrow();
    expect(frozen.message).toBe("Protocol selector is RTMPS, but the URL is RTMP.");
  });
});

describe("localizeFaceTrackingText", () => {
  it("localizes known summaries and keeps unknown text", () => {
    expect(localizeFaceTrackingText("Face tracking is disabled.")).toBe("フェイストラッキングは無効です。");
    expect(localizeFaceTrackingText("Face tracking is ready with 2 prepared PNGTuber sources.")).toContain("2 件");
    expect(localizeFaceTrackingText("Totally new sentence.")).toBe("Totally new sentence.");
  });
});

describe("stream start preflight localization", () => {
  const blockedReport = () => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    return createStreamStartPreflightReport({
      readiness: createReadinessReport(scene, profile),
      streamStatus: "idle",
      profile
    });
  };

  const twitchReport = () => {
    const base = applyDestinationPreset(validProfile(), "twitch-auto");
    const profile: StudioProfile = {
      ...base,
      destination: { ...base.destination, streamKey: "live_user_123456" },
      micEffects: { ...base.micEffects, inputGainDb: 12 }
    };
    const scene = addSource(
      setVisibility(createDefaultScene(), "source-background", false),
      createSource("chat")
    );
    return createStreamStartPreflightReport({
      readiness: createReadinessReport(scene, profile),
      streamStatus: "live",
      profile,
      enginePlatform: "web"
    });
  };

  it("localizes summary and primary action for blocked, warning and ready states", () => {
    const blocked = blockedReport();
    expect(blocked.status).toBe("blocked");
    expect(localizePreflightSummary(blocked)).toBe(`配信開始前の要対応が ${blocked.blocks.length} 件あります。`);
    expectCleanJapanese(localizePreflightPrimaryAction(blocked));

    const ready = {
      ...blocked,
      status: "ready" as const,
      canStart: true,
      summary: "Launch preflight is ready.",
      primaryAction: "Start the stream when you are ready.",
      blocks: [],
      warnings: [],
      issues: []
    };
    expect(localizePreflightSummary(ready)).toBe("配信開始前チェックは完了しています。");
    expect(localizePreflightPrimaryAction(ready)).toBe("準備ができたら配信を開始してください。");

    const warning = {
      ...ready,
      status: "warning" as const,
      canStart: true,
      summary: "1 launch warning to review.",
      primaryAction: blocked.blocks[0]!.recommendation,
      warnings: [{ ...blocked.blocks[0]!, severity: "warning" as const }]
    };
    expect(localizePreflightSummary(warning)).toBe("配信開始前の警告が 1 件あります。確認してください。");
    expectCleanJapanese(localizePreflightPrimaryAction(warning));
  });

  it("localizes label, message and recommendation of every issue produced by real reports", () => {
    for (const report of [blockedReport(), twitchReport()]) {
      const localized = localizeStreamStartPreflight(report);
      expect(localized.issues.length).toBe(report.issues.length);
      expect(localized.blocks.length).toBe(report.blocks.length);
      expect(localized.warnings.length).toBe(report.warnings.length);
      for (const item of localized.issues) {
        expectCleanJapanese(item.label, `${item.code} label`);
        expectCleanJapanese(item.message, `${item.code} message`);
        expectCleanJapanese(item.recommendation, `${item.code} recommendation`);
      }
      expectCleanJapanese(localized.summary);
      expectCleanJapanese(localized.primaryAction);
    }
  });

  it("keeps codes, severity, area and status untouched", () => {
    const report = twitchReport();
    const localized = localizeStreamStartPreflight(report);
    expect(localized.status).toBe(report.status);
    expect(localized.canStart).toBe(report.canStart);
    expect(localized.issues.map((item) => [item.code, item.severity, item.area])).toEqual(
      report.issues.map((item) => [item.code, item.severity, item.area])
    );
  });

  it("localizes engine, publishing, chat and OAuth codes with dynamic values", () => {
    const base = { severity: "block" as const, area: "engine" as const, label: "Engine", recommendation: "" };
    expect(
      localizePreflightIssue({
        ...base,
        code: "engine-native-required",
        message: "Native streaming engine is required for platform-visible streams, but current engine platform is web."
      }).message
    ).toContain("web");
    expect(
      localizePreflightIssue({
        ...base,
        code: "publishing-twitch-title-mismatch",
        area: "publishing",
        label: "Twitch title",
        message: 'Twitch dashboard title is "Old", but the app is configured for "New".',
        recommendation: "Apply Twitch metadata or update the app title so both match before starting."
      })
    ).toMatchObject({
      label: "Twitch タイトル",
      message: "Twitch ダッシュボードのタイトルは「Old」ですが、アプリの設定は「New」です。"
    });
    expect(
      localizePreflightIssue({
        ...base,
        code: "publishing-youtube-status-stale",
        area: "publishing",
        label: "YouTube status",
        message: "YouTube dashboard status is 12 minutes old.",
        recommendation: "Refresh YouTube status within 10 minutes of starting a production stream."
      })
    ).toMatchObject({
      message: "YouTube のダッシュボードの状態が 12 分前のものです。",
      recommendation: "本番配信を始める前の 10 分以内に、YouTube の状態を更新してください。"
    });
    expect(
      localizePreflightIssue({
        ...base,
        code: "chat-youtube-oauth-expired",
        area: "chat",
        label: "Platform chat OAuth",
        message: "YouTube chat readout OAuth credential has expired and needs refresh.",
        recommendation: "Refresh YouTube OAuth before using YouTube chat readout."
      })
    ).toMatchObject({
      message: "YouTube のコメント読み上げの OAuth 認証情報の有効期限が切れています。更新が必要です。",
      recommendation: "YouTube のコメント読み上げを使う前に、YouTube の OAuth を更新してください。"
    });
    expect(
      localizePreflightIssue({
        ...base,
        code: "chat-reader-author-rate-limit-loose",
        area: "chat",
        label: "Chat safety",
        message: "Per-viewer chat rate limit is loose at 30 messages per minute.",
        recommendation: "Use a per-viewer limit of 12 messages per minute or lower before public streams."
      }).message
    ).toBeTruthy();
  });

  it("builds the localized block message used by status banners", () => {
    const blocked = blockedReport();
    const message = localizeStreamStartPreflightBlockMessage(blocked);
    expect(message.startsWith("配信開始前チェックで停止しました: ")).toBe(true);
    expect(message).not.toMatch(emDash);
    expect(formatStreamStartPreflightBlockMessage(blocked)).toContain("Launch preflight blocked");
    expect(localizeStreamStartPreflightBlockMessage({ ...blocked, canStart: true })).toBe(
      "配信開始前チェックを通過しました。"
    );

    const many = {
      ...blocked,
      blocks: [...blocked.blocks, ...blocked.blocks, ...blocked.blocks, ...blocked.blocks]
    };
    expect(localizeStreamStartPreflightBlockMessage(many)).toMatch(/\(ほか \d+ 件\)$/);
  });

  it("falls back for unknown codes, labels and recommendations", () => {
    const unknown = {
      code: "totally-new",
      severity: "warning" as const,
      area: "scene" as const,
      label: "Fresh label",
      message: "Fresh message.",
      recommendation: "Fresh recommendation."
    };
    expect(localizePreflightIssue(unknown)).toEqual(unknown);
    expect(() => localizePreflightIssue({ ...unknown, code: "readiness-also-new" })).not.toThrow();
    expect(localizePreflightIssue({ ...unknown, code: "readiness-also-new" }).message).toBe("Fresh message.");
  });

  it("does not mutate frozen reports", () => {
    const report = deepFreeze(twitchReport());
    const before = JSON.stringify(report);
    expect(() => localizeStreamStartPreflight(report)).not.toThrow();
    expect(() => localizeStreamStartPreflightBlockMessage(report)).not.toThrow();
    expect(JSON.stringify(report)).toBe(before);
  });
});

describe("diagnostic localization", () => {
  const health = (update: Partial<StreamHealth> = {}): StreamHealth => ({ ...initialStreamState.health, ...update });

  const diagnosticsFor = (status: "idle" | "live", healthUpdate: Partial<StreamHealth> = {}) => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    return createStreamDiagnostics(scene, profile, createReadinessReport(scene, profile), {
      state: { status },
      health: health({ message: "Live", ...healthUpdate })
    });
  };

  it("localizes the diagnostics summary for fail, warn and pass", () => {
    const failing = diagnosticsFor("idle");
    expect(failing.status).toBe("fail");
    expect(localizeDiagnosticSummary(failing)).toMatch(/^配信前に解消が必要な診断が \d+ 件あります。$/);

    const base = { checks: [], summary: "" };
    expect(localizeDiagnosticSummary({ ...base, status: "warn", summary: "3 diagnostic warnings to review." })).toBe(
      "確認が必要な診断の警告が 3 件あります。"
    );
    expect(
      localizeDiagnosticSummary({ ...base, status: "pass", summary: "Diagnostics are clean for the configured target." })
    ).toBe("設定した配信先に対して、診断に問題はありません。");
  });

  it("localizes labels and messages of real checks and keeps codes and statuses", () => {
    const live = diagnosticsFor("live", { bitrateKbps: 100, fps: 10, droppedFrames: 4, reconnectAttempts: 2 });
    expect(live.checks.length).toBeGreaterThan(10);
    for (const check of live.checks) {
      const localized = localizeDiagnosticCheck(check);
      expect(localized.code).toBe(check.code);
      expect(localized.status).toBe(check.status);
      expectCleanJapanese(localized.label, `${check.code} label`);
    }

    const byCode = Object.fromEntries(live.checks.map((check) => [check.code, localizeDiagnosticCheck(check)]));
    expect(
      localizeDiagnosticCheck({
        code: "transport-plain-rtmp",
        status: "warn",
        label: "Transport",
        message: "RTMP is unencrypted. Prefer RTMPS when the platform supports it."
      })
    ).toMatchObject({ label: "通信方式", message: "RTMP は暗号化されません。配信先が対応していれば RTMPS を使ってください。" });
    expect(byCode["telemetry-drops-present"]?.message).toBe("ドロップフレームが 4 件報告されています。");
    expect(byCode["telemetry-reconnects"]?.message).toBe("再接続の試行が 2 回報告されています。");
    expect(byCode["telemetry-fps-low"]?.message).toContain("目標");
    expect(byCode["telemetry-bitrate-low"]?.message).toContain("75%");
    expect(byCode["stream-key-missing"]?.message).toBe("配信前にストリームキーが必要です。");

    for (const code of [
      "stream-key-missing",
      "telemetry-drops-present",
      "telemetry-reconnects",
      "telemetry-fps-low",
      "telemetry-bitrate-low"
    ]) {
      expectCleanJapanese(byCode[code]!.message, code);
    }
  });

  it("localizes readiness-derived checks via the readiness mapping", () => {
    const check = {
      code: "readiness-stream-key-required",
      status: "fail" as const,
      label: "streamKey",
      message: "Stream key is required."
    };
    expect(localizeDiagnosticCheck(check)).toEqual({ ...check, label: "ストリームキー", message: "ストリームキーを入力してください。" });
  });

  it("keeps engine failure details and unknown checks intact", () => {
    const custom = { code: "engine-failed", status: "fail" as const, label: "Engine", message: "Encoder crashed at frame 12." };
    expect(localizeDiagnosticCheck(custom).message).toBe("Encoder crashed at frame 12.");
    const unknown = { code: "brand-new-check", status: "info" as const, label: "Brand new", message: "Raw text." };
    expect(localizeDiagnosticCheck(unknown)).toEqual(unknown);
    expect(localizeDiagnosticCheck({ ...unknown, code: "native-runtime-failed" }).message).toBe("Raw text.");
  });

  it("localizes quality incident and audio guard summaries", () => {
    expect(localizeQualityIncidentSummary("No active quality incidents.")).toBe("現在、画質のインシデントはありません。");
    expect(localizeQualityIncidentSummary("2 critical quality incidents and 1 warning active.")).toBe(
      "重大な画質インシデントが 2 件、警告が 1 件発生しています。"
    );
    expect(localizeQualityIncidentSummary("3 quality warnings active.")).toBe("画質の警告が 3 件発生しています。");
    expect(localizeQualityIncidentSummary("Unknown wording.")).toBe("Unknown wording.");
    expect(
      localizeDiagnosticCheck({
        code: "quality-incidents-critical",
        status: "fail",
        label: "Quality incidents",
        message: "1 critical quality incident and 0 warnings active."
      }).message
    ).toBe("重大な画質インシデントが 1 件、警告が 0 件発生しています。");
    expect(
      localizeDiagnosticCheck({
        code: "broadcast-audio-guard-warn",
        status: "warn",
        label: "Audio peak guard",
        message: "Native broadcast PCM is clipping at 12% of measured samples."
      }).message
    ).toBe("ネイティブ配信音声の測定サンプルの 12% で音が割れています。");
  });

  it("localizes native runtime and recovery checks with dynamic values", () => {
    expect(
      localizeDiagnosticCheck({
        code: "native-runtime-congested",
        status: "warn",
        label: "Native runtime",
        message: "Native publisher is congested with 7/10 queued items."
      }).message
    ).toBe("ネイティブ配信が混雑しています。待機中のデータは 7/10 件です。");
    expect(
      localizeDiagnosticCheck({
        code: "recovery-armed",
        status: "pass",
        label: "Recovery",
        message: "Recovery policy is armed and live telemetry is healthy."
      })
    ).toMatchObject({ label: "自動復旧", message: "自動復旧は待機中で、ライブのテレメトリは良好です。" });
  });

  it("does not mutate frozen diagnostics", () => {
    const diagnostics = deepFreeze(diagnosticsFor("live", { droppedFrames: 1 }));
    const before = JSON.stringify(diagnostics);
    expect(() => localizeDiagnosticSummary(diagnostics)).not.toThrow();
    for (const check of diagnostics.checks) {
      expect(() => localizeDiagnosticCheck(check)).not.toThrow();
    }
    expect(JSON.stringify(diagnostics)).toBe(before);
  });
});

describe("quality advisor localization", () => {
  const target: QualityProfile = createDefaultStudioProfile().quality;

  const snapshot = (update: Partial<StreamHealth> = {}) => ({
    state: { status: "live" as const },
    health: {
      ...initialStreamState.health,
      bitrateKbps: target.videoBitrateKbps,
      fps: target.fps,
      elapsedSeconds: 12,
      ...update
    }
  });

  const advisorFor = (update: Partial<StreamHealth> = {}) => {
    const live = { ...snapshot(update), nativeRuntime: null };
    const first = createStreamHealthSample(snapshot({ elapsedSeconds: 1 }), new Date("2026-06-23T00:00:01.000Z"));
    const last = createStreamHealthSample(snapshot({ elapsedSeconds: 6, ...update }), new Date("2026-06-23T00:00:06.000Z"));
    const history = summarizeStreamHealthHistory(
      [first, last].filter((sample): sample is StreamHealthSample => Boolean(sample)),
      { bitrateKbps: target.videoBitrateKbps, fps: target.fps }
    );
    return createStreamQualityAdvisor({
      quality: target,
      incidents: createStreamQualityIncidents(live, target),
      history,
      recovery: createStreamRecoveryStatus(live, target)
    });
  };

  it("labels every action in Japanese", () => {
    const actions: StreamQualityAdvisorAction[] = ["maintain", "monitor", "lower-quality", "reconnect", "stop"];
    for (const action of actions) {
      expectCleanJapanese(qualityAdvisorActionLabel(action), action);
    }
    expect(qualityAdvisorActionLabel("stop")).toBe("停止");
  });

  it("localizes summary, recommendation and action label of a healthy advisor", () => {
    const advisor = advisorFor();
    expect(advisor.action).toBe("maintain");
    const localized = localizeQualityAdvisor(advisor);
    expect(localized.actionLabel).toBe("現状維持");
    expect(localized.summary).toBe("現在の画質の目標で問題ありません。");
    expect(localized.recommendation).toBe("現在の目標を、動作確認済みの基準として維持してください。");
    expect(localized.action).toBe("maintain");
  });

  it("localizes degraded advisors and preserves target payloads", () => {
    const advisor = advisorFor({ bitrateKbps: 100, droppedFrames: 900, reconnectAttempts: 5 });
    expect(advisor.action).not.toBe("maintain");
    const localized = localizeQualityAdvisor(advisor);
    expectCleanJapanese(localized.summary, advisor.summary);
    expectCleanJapanese(localized.recommendation, advisor.recommendation);
    expect(localized.currentTarget).toEqual(advisor.currentTarget);
    expect(localized.suggestedTarget).toEqual(advisor.suggestedTarget);
    expect(localized.severity).toBe(advisor.severity);
  });

  it("localizes recommendations that embed a suggested profile", () => {
    const base = advisorFor();
    const localized = localizeQualityAdvisor({
      ...base,
      action: "lower-quality",
      summary: "Lower quality is recommended for the next attempt.",
      recommendation: "Use Standard 720p or an equivalent 2500 kbps / 30 fps target before the next long stream.",
      reason: "Reconnect attempt 2/3 is in progress."
    });
    expect(localized.recommendation).toBe(
      "次の長時間配信の前に、Standard 720p か、同等の 2500 kbps / 30 fps の目標に切り替えてください。"
    );
    expect(localized.reason).toBe("再接続を試行中です(2/3 回目)。");
    expect(localized.actionLabel).toBe("画質を下げる");
  });

  it("falls back for unknown text and never mutates input", () => {
    const base = deepFreeze({
      ...advisorFor(),
      summary: "Something unprecedented.",
      reason: "Unprecedented reason.",
      recommendation: "Unprecedented recommendation."
    });
    const localized = localizeQualityAdvisor(base);
    expect(localized.summary).toBe("Something unprecedented.");
    expect(localized.reason).toBe("Unprecedented reason.");
    expect(localized.recommendation).toBe("Unprecedented recommendation.");
    expect(base.summary).toBe("Something unprecedented.");
  });
});

describe("platform quality recommendation localization", () => {
  it("localizes summaries, sources and change lines", () => {
    const base = applyDestinationPreset(createDefaultStudioProfile(), "twitch-auto");
    const profile: StudioProfile = { ...base, quality: { ...base.quality, videoBitrateKbps: 9000, fps: 24 } };
    const recommendation = createPlatformQualityRecommendation(profile);
    const localized = localizePlatformQualityRecommendation(recommendation);
    expectCleanJapanese(localized.summary);
    expect(localized.sourceLabel).toMatch(japanese);
    expect(localized.changes.length).toBeGreaterThan(0);
    for (const change of localized.changes) {
      expectCleanJapanese(change);
    }
    expect(localized.target).toEqual(recommendation.target);
    expect(localized.status).toBe(recommendation.status);

    const custom = createPlatformQualityRecommendation({
      ...createDefaultStudioProfile(),
      destination: { ...createDefaultStudioProfile().destination, platform: "custom" }
    });
    expect(localizePlatformQualityRecommendation(custom).summary).toBe(
      "カスタム配信先には、配信先別の画質の目安はありません。"
    );
  });
});

describe("platform publishing preflight localization", () => {
  const now = new Date("2026-06-23T00:05:00.000Z");

  const credential = (): PlatformChatOAuthCredential => ({
    platform: "youtube",
    accessToken: "youtube-access",
    refreshToken: "youtube-refresh",
    expiresAt: Date.parse("2099-01-01T00:00:00.000Z"),
    scopes: [YOUTUBE_LIVE_MANAGE_SCOPE],
    twitchLogin: null,
    twitchUserId: null,
    validatedAt: Date.parse("2026-06-23T00:00:00.000Z"),
    clientId: "youtube-client",
    redirectUri: "com.mobilelivecaster.app:/oauth/youtube"
  });

  const profile = (update: Partial<StudioProfile["platformPublishing"]> = {}): StudioProfile => ({
    ...createDefaultStudioProfile(),
    destination: { ...createDefaultStudioProfile().destination, streamKey: "stream-key" },
    platformPublishing: {
      ...createDefaultStudioProfile().platformPublishing,
      youtubeStreamId: "stream-id",
      youtubeBroadcastId: "broadcast-id",
      youtubeBroadcastStatus: "testing",
      youtubeStreamStatus: "active",
      youtubeStreamHealthStatus: "ok",
      youtubeStreamHealthIssues: [],
      youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z",
      ...update
    }
  });

  const reportFor = (
    transitionStatus: "testing" | "live" | "complete",
    update: Partial<StudioProfile["platformPublishing"]> = {},
    streamStatus: "idle" | "live" = "idle"
  ) =>
    createYouTubeBroadcastTransitionPreflightReport({
      profile: profile(update),
      transitionStatus,
      streamStatus,
      platformChatOAuthCredential: credential(),
      validation: { status: "needs-test", recommendedNextStep: "Keep private validation controlled." },
      now
    });

  it("localizes ready, warning and blocked reports without touching structure", () => {
    const reports = [
      reportFor("testing"),
      reportFor("live", { privacyStatus: "private", youtubeBroadcastPrivacyStatus: "public" }, "live"),
      reportFor("complete", { youtubeBroadcastId: "" }, "live"),
      reportFor("live", { youtubeStatusCheckedAt: "2026-06-22T20:00:00.000Z" }, "idle"),
      reportFor("live", { youtubeStreamId: "saved-stream", youtubeBroadcastBoundStreamId: "bound-stream" }, "live")
    ];
    for (const report of reports) {
      const localized = localizePlatformPublishingPreflight(report);
      expect(localized.status).toBe(report.status);
      expect(localized.canProceed).toBe(report.canProceed);
      expect(localized.issues.map((item) => item.code)).toEqual(report.issues.map((item) => item.code));
      expectCleanJapanese(localized.summary, report.summary);
      expectCleanJapanese(localized.primaryAction, report.primaryAction);
      for (const item of localized.issues) {
        expectCleanJapanese(item.label, `${item.code} label`);
        expectCleanJapanese(item.message, `${item.code} message`);
        expectCleanJapanese(item.recommendation, `${item.code} recommendation`);
      }
    }
  });

  it("builds the localized block message", () => {
    const blocked = reportFor("complete", { youtubeBroadcastId: "" }, "live");
    expect(blocked.canProceed).toBe(false);
    const message = localizePlatformPublishingPreflightBlockMessage(blocked);
    expect(message.startsWith("配信先の公開前チェックで停止しました: ")).toBe(true);
    expect(formatPlatformPublishingPreflightBlockMessage(blocked)).toContain("Platform publishing preflight blocked");
    expect(localizePlatformPublishingPreflightBlockMessage(reportFor("testing"))).toBe(
      "配信先の公開前チェックを通過しました。"
    );
  });

  it("keeps unknown issues untouched and never mutates the report", () => {
    const report = deepFreeze(reportFor("live", { youtubeBroadcastId: "" }, "idle"));
    const before = JSON.stringify(report);
    expect(() => localizePlatformPublishingPreflight(report)).not.toThrow();
    expect(JSON.stringify(report)).toBe(before);

    const unknownReport = {
      ...reportFor("testing"),
      summary: "Brand new summary.",
      primaryAction: "Brand new action.",
      issues: [
        {
          code: "totally-new",
          severity: "warning" as const,
          label: "Fresh",
          message: "Fresh message.",
          recommendation: "Fresh recommendation."
        }
      ],
      blocks: [],
      warnings: []
    };
    const localized = localizePlatformPublishingPreflight(unknownReport);
    expect(localized.summary).toBe("Brand new summary.");
    expect(localized.issues[0]?.message).toBe("Fresh message.");
  });
});

describe("Astra R1 regressions", () => {
  const protoKeys = ["__proto__", "constructor", "toString", "valueOf", "hasOwnProperty"];

  const preflightIssue = (code: string, message: string) => ({
    code,
    severity: "block" as const,
    area: "destination" as const,
    label: "Endpoint",
    message,
    recommendation: "Resolve launch blocks before going live."
  });

  describe("Object.prototype keys never leak out of dictionary lookups", () => {
    it.each(protoKeys)("returns strings and falls back safely for %s", (key) => {
      const raw = `Raw ${key} message.`;

      expect(localizeReadinessIssueMessage(issue(key, raw))).toBe(raw);
      expect(localizeReadinessIssueMessage(issue(`readiness-${key}`, raw))).toBe(raw);

      for (const code of [key, `readiness-${key}`, `chat-platform-${key}`, `validation-evidence-persistence-${key}`, `x-oauth-${key}`]) {
        const localized = localizePreflightIssue({
          ...preflightIssue(code, raw),
          area: key as never,
          label: key,
          recommendation: key
        });
        expect(localized.code).toBe(code);
        expect(localized.area).toBe(key);
        expect(localized.label).toBe(key);
        expect(localized.message).toBe(raw);
        expect(localized.recommendation).toBe(key);
      }

      // メッセージ側が辞書キーに当たる経路(chat-platform / evidence persistence / recovery)
      expect(localizePreflightIssue(preflightIssue("chat-platform-new", key)).message).toBe(key);
      expect(localizePreflightIssue(preflightIssue("validation-evidence-persistence-new", key)).message).toBe(key);
      expect(localizeDiagnosticCheck({ code: "recovery-new", status: "info", label: key, message: key })).toEqual({
        code: "recovery-new",
        status: "info",
        label: key,
        message: key
      });

      for (const code of [key, `readiness-${key}`, `engine-${key}`, `native-runtime-${key}`, `quality-advisor-${key}`]) {
        const check = localizeDiagnosticCheck({ code, status: "info", label: key, message: raw });
        expect(typeof check.label).toBe("string");
        expect(check.label).toBe(key);
        expect(check.message).toBe(raw);
      }

      const publishing = localizePlatformPublishingPreflightIssue({
        code: key,
        severity: "block",
        label: key,
        message: raw,
        recommendation: key
      });
      expect(publishing.label).toBe(key);
      expect(publishing.message).toBe(raw);
      expect(publishing.recommendation).toBe(key);
      expect(localizePlatformPublishingPreflightIssue({ ...publishing, code: `youtube-transition-oauth-${key}`, message: key }).message).toBe(key);

      expect(localizeFaceTrackingText(key)).toBe(key);
      expect(localizeQualityIncidentSummary(key)).toBe(key);
      expect(qualityAdvisorActionLabel(key as StreamQualityAdvisorAction)).toBe(key);

      const advisor = localizeQualityAdvisor({
        action: key,
        summary: key,
        reason: key,
        recommendation: key
      } as never);
      expect(advisor.actionLabel).toBe(key);
      expect(advisor.summary).toBe(key);
      expect(advisor.reason).toBe(key);
      expect(advisor.recommendation).toBe(key);

      const quality = localizePlatformQualityRecommendation({
        summary: key,
        sourceLabel: key,
        changes: [key]
      } as never);
      expect(quality.summary).toBe(key);
      expect(quality.sourceLabel).toBe(key);
      expect(quality.changes).toEqual([key]);
    });

    it("keeps prototype-named dynamic values inside localized sentences as plain text", () => {
      const message = localizeReadinessIssueMessage(
        issue("scene-live2d-model3-reference-extension", 'constructor reference "a.png" should end with .moc3.')
      );
      expect(typeof message).toBe("string");
      expect(message).toContain("constructor");
      expect(message).not.toMatch(/\[object|function/);

      const unsafe = localizeReadinessIssueMessage(
        issue("scene-live2d-model3-unsafe-reference", '__proto__ reference "a.png" toString.')
      );
      expect(typeof unsafe).toBe("string");
      expect(unsafe).not.toMatch(/\[object|function/);
    });
  });

  describe("unknown engine-* diagnostics keep their original message", () => {
    it("does not collapse an unknown engine code into a generic state line", () => {
      const check = { code: "engine-new", status: "fail" as const, label: "Engine", message: "Encoder unavailable." };
      expect(localizeDiagnosticCheck(check).message).toBe("Encoder unavailable.");
      expect(localizeDiagnosticCheck(check).message).not.toContain("配信エンジンの状態: 不明");
    });

    it("keeps unknown states and unrelated wording for engine-* codes", () => {
      for (const message of ["Streaming engine state is exploding.", "Something else entirely.", ""]) {
        expect(localizeDiagnosticCheck({ code: "engine-exploding", status: "warn", label: "Engine", message }).message).toBe(message);
      }
    });

    it("still translates the known engine states", () => {
      expect(
        localizeDiagnosticCheck({ code: "engine-live", status: "pass", label: "Engine", message: "Streaming engine state is live." }).message
      ).toBe("配信エンジンの状態: 配信中");
      expect(
        localizeDiagnosticCheck({ code: "engine-preparing", status: "warn", label: "Engine", message: "Streaming engine is preparing." }).message
      ).toBe("配信エンジンは準備中です。");
    });
  });

  describe("localizePreflightSummary never interpolates null or undefined", () => {
    const base = { canStart: false, primaryAction: "", issues: [] };

    it("returns an empty blocked summary verbatim", () => {
      const text = localizePreflightSummary({ ...base, status: "blocked", blocks: [], warnings: [], summary: "" });
      expect(text).toBe("");
      expect(text).not.toMatch(/null|undefined|NaN/);
    });

    it("returns an empty warning summary verbatim", () => {
      const text = localizePreflightSummary({ ...base, canStart: true, status: "warning", blocks: [], warnings: [], summary: "" });
      expect(text).toBe("");
      expect(text).not.toMatch(/null|undefined|NaN/);
    });

    it("keeps a zero-count summary verbatim and translates a positive summary count", () => {
      expect(
        localizePreflightSummary({ ...base, status: "blocked", blocks: [], warnings: [], summary: "0 launch blocks before Go Live." })
      ).toBe("0 launch blocks before Go Live.");
      expect(
        localizePreflightSummary({ ...base, status: "blocked", blocks: [], warnings: [], summary: "2 launch blocks before Go Live." })
      ).toBe("配信開始前の要対応が 2 件あります。");
    });

    it("never leaks null or undefined from other count interpolations", () => {
      const checks = [
        issue("scene-complexity-total-source-count", "Many scene sources."),
        issue("scene-complexity-visible-source-count", "Many."),
        issue("scene-complexity-visible-overlay-count", "Many."),
        issue("scene-complexity-text-overlay-count", "Many."),
        issue("scene-complexity-chat-overlay-count", "Many."),
        issue("scene-layered-rig-source-limit", "Many."),
        issue("quality-high-frame-rate-bitrate", "Needs more."),
        issue("scene-vrm-vrm-texture-budget", "Many."),
        issue("scene-vrm-vrm-mesh-primitive-budget", "Many."),
        issue("scene-native-composition-native-overlays", "Unparsable.")
      ];
      for (const item of checks) {
        expect(localizeReadinessIssueMessage(item), item.code).not.toMatch(/null|undefined|NaN/);
      }
      for (const code of ["telemetry-bitrate-low", "telemetry-fps-low", "telemetry-fps-idle", "telemetry-drops-present", "telemetry-reconnects", "scene-visible", "native-runtime-congested"]) {
        const message = localizeDiagnosticCheck({ code, status: "warn", label: "Telemetry", message: "No digits here." }).message;
        expect(message, code).not.toMatch(/null|undefined|NaN/);
      }
      for (const status of ["fail", "warn"] as const) {
        expect(localizeDiagnosticSummary({ status, summary: "", checks: [] })).not.toMatch(/null|undefined|NaN/);
      }
    });
  });

  describe("dynamic proper nouns are never rewritten", () => {
    const categoryMessage = (dashboard: string, app: string) =>
      localizePreflightIssue(
        preflightIssue(
          "publishing-twitch-category-mismatch",
          `Twitch dashboard category is ${dashboard}, but the app is configured for ${app}.`
        )
      ).message;

    it("keeps a Twitch category named unknown-world verbatim", () => {
      const message = categoryMessage("unknown-world (509658)", "Just Chatting (509658)");
      expect(message).toContain("unknown-world (509658)");
      expect(message).not.toContain("不明-world");
      expect(categoryMessage("Just Chatting", "unknown-world")).toContain("unknown-world");
      expect(categoryMessage("Just Chatting", "unknown-world")).not.toContain("不明");
    });

    it("keeps names that merely contain unknown in any position", () => {
      for (const name of ["Unknown Pleasures", "unknownGame", "the unknown", "Terra Incognita (unknown)", "unknown-world (unknown)"]) {
        const message = categoryMessage(name, "Just Chatting");
        expect(message, name).toContain(name);
      }
    });

    it("still translates the domain's exact unset-category tokens", () => {
      expect(categoryMessage("unknown", "Just Chatting")).toBe(
        "Twitch ダッシュボードのカテゴリは 不明 ですが、アプリの設定は Just Chatting です。"
      );
      expect(categoryMessage("unknown (123)", "Just Chatting (456)")).toBe(
        "Twitch ダッシュボードのカテゴリは 不明 (123) ですが、アプリの設定は Just Chatting (456) です。"
      );
    });

    it("keeps unknown inside titles, languages and OAuth purpose labels untouched", () => {
      const title = localizePreflightIssue(
        preflightIssue("publishing-twitch-title-mismatch", 'Twitch dashboard title is "unknown-world live", but the app is configured for "unknown".')
      ).message;
      expect(title).toContain("「unknown-world live」");
      expect(title).toContain("「unknown」");
      const language = localizePreflightIssue(
        preflightIssue("publishing-twitch-language-mismatch", "Twitch dashboard language is unknown-world, but the app is configured for en.")
      ).message;
      expect(language).toContain("unknown-world");
    });
  });
});

describe("Astra R2 regressions: dynamic details are never collapsed into a generic sentence", () => {
  const preflightIssue = (code: string, message: string, label = "Engine") => ({
    code,
    severity: "block" as const,
    area: "engine" as const,
    label,
    message,
    recommendation: "Wait for the current stream operation to finish before starting again."
  });

  describe("engine-preparing / engine-stopping", () => {
    it.each(["engine-preparing", "engine-stopping"])("keeps a specific diagnostic failure detail for %s", (code) => {
      const message = localizeDiagnosticCheck({
        code,
        status: "fail",
        label: "Engine",
        message: "Encoder initialization timed out."
      }).message;
      expect(message).toContain("Encoder initialization timed out.");
      expect(message).not.toBe("配信エンジンは準備中です。");
      expect(message).not.toBe("配信エンジンは停止処理中です。");
      expect(message).toMatch(/^配信エンジン(準備中|停止処理中): /);
      expectCleanJapanese(message);
    });

    it("still translates the exact upstream boilerplate", () => {
      expect(
        localizeDiagnosticCheck({ code: "engine-preparing", status: "info", label: "Engine", message: "Streaming engine is preparing." }).message
      ).toBe("配信エンジンは準備中です。");
      expect(
        localizeDiagnosticCheck({ code: "engine-stopping", status: "info", label: "Engine", message: "Streaming engine is stopping." }).message
      ).toBe("配信エンジンは停止処理中です。");
    });

    it("does not translate boilerplate for the other state as if it matched", () => {
      const message = localizeDiagnosticCheck({
        code: "engine-preparing",
        status: "info",
        label: "Engine",
        message: "Streaming engine is stopping."
      }).message;
      expect(message).toContain("Streaming engine is stopping.");
    });

    it.each(["engine-preparing", "engine-stopping", "engine-live", "engine-reconnecting", "engine-previous-failure"])(
      "keeps a specific start preflight detail for %s",
      (code) => {
        const message = localizePreflightIssue(preflightIssue(code, "Encoder initialization timed out.")).message;
        expect(message).toContain("Encoder initialization timed out.");
        expectCleanJapanese(message);
      }
    );

    it("translates the exact start preflight boilerplate", () => {
      expect(localizePreflightIssue(preflightIssue("engine-preparing", "Stream encoder is still preparing.")).message).toBe(
        "配信エンコーダーがまだ準備中です。"
      );
      expect(localizePreflightIssue(preflightIssue("engine-stopping", "Stream shutdown is still in progress.")).message).toBe(
        "配信の停止処理がまだ続いています。"
      );
    });

    it("produces the real diagnostics engine check in Japanese", () => {
      const scene = createDefaultScene();
      const profile = createDefaultStudioProfile();
      for (const status of ["preparing", "stopping"] as const) {
        const diagnostics = createStreamDiagnostics(scene, profile, createReadinessReport(scene, profile), {
          state: { status },
          health: { ...initialStreamState.health, message: "Encoder initialization timed out." }
        });
        const engine = diagnostics.checks.find((check) => check.code === `engine-${status}`);
        expect(engine, status).toBeDefined();
        expect(localizeDiagnosticCheck(engine!).message).toBe(
          status === "preparing" ? "配信エンジンは準備中です。" : "配信エンジンは停止処理中です。"
        );
      }
    });
  });

  describe("face-tracking-not-production-ready", () => {
    it("translates the missing visible avatar cause instead of a generic line", () => {
      const message = localizeReadinessIssueMessage(
        issue("face-tracking-not-production-ready", "Face tracking is enabled, but no visible avatar source is in the scene.")
      );
      expect(message).toBe("フェイストラッキングは有効ですが、シーンに表示中のアバターソースがありません。");
      expect(message).not.toBe("フェイストラッキングは本番配信の準備ができていません。");
    });

    it("translates every upstream cause distinctly", () => {
      const causes = [
        "Face tracking is enabled, but no visible avatar source is in the scene.",
        "Face tracking is targeting Live2D and needs release-trusted native Cubism renderer proof.",
        "Face tracking is targeting VRM/VRoid, but native VRM renderer proof is not ready yet.",
        "Face tracking is enabled, but visible PNGTuber sources do not have prepared still-image assets.",
        "Still-image avatar rig needs review: Mouth line overlaps the chin.",
        "Still-image avatar rig high-fidelity score is 62/100 C.",
        "Face tracking is using simulated input.",
        "Native face tracking is enabled, but the latest face state is lost.",
        "Native face tracking has not reported runtime status yet.",
        "Native face tracking runtime is stale by 4200 ms.",
        "Native face tracking is reading, but landmark confidence is 41%.",
        "Native face tracking is reading, but no visible avatar source has applied motion yet."
      ];
      const localized = causes.map((cause) => localizeReadinessIssueMessage(issue("face-tracking-not-production-ready", cause)));
      for (const [index, text] of localized.entries()) {
        expectCleanJapanese(text, causes[index]);
        expect(text, causes[index]).not.toBe("フェイストラッキングは本番配信の準備ができていません。");
      }
      expect(new Set(localized).size).toBe(causes.length);
      expect(localized[4]).toContain("Mouth line overlaps the chin.");
      expect(localized[5]).toContain("62/100");
      expect(localized[9]).toContain("4200 ms");
      expect(localized[10]).toContain("41%");
    });

    it("keeps an unknown cause verbatim behind a Japanese heading", () => {
      for (const code of ["readiness-face-tracking-not-production-ready"]) {
        const message = localizePreflightIssue(preflightIssue(code, "Camera permission was revoked by the OS.", "Scene")).message;
        expect(message, code).toBe("フェイストラッキングは本番配信の準備ができていません: Camera permission was revoked by the OS.");
      }
      expect(
        localizeReadinessIssueMessage(issue("face-tracking-not-production-ready", "Camera permission was revoked by the OS."))
      ).toBe("フェイストラッキングは本番配信の準備ができていません: Camera permission was revoked by the OS.");
      expect(
        localizePreflightIssue(preflightIssue("avatar-face-tracking-not-production-ready", "Camera permission was revoked by the OS.")).message
      ).toContain("Camera permission was revoked by the OS.");
    });
  });

  describe("validation-evidence-persistence-*", () => {
    const evidence = (code: string, message: string) =>
      localizePreflightIssue({ ...preflightIssue(code, message, "Encrypted validation evidence"), area: "validation" as const })
        .message;

    it("keeps the session summaries target", () => {
      const message = evidence("validation-evidence-persistence-unavailable", "Encrypted evidence storage is unavailable for session summaries.");
      expect(message).toBe("暗号化証跡ストレージを利用できません(対象: セッションの概要)。");
      expect(message).not.toBe("暗号化証跡ストレージの状態を確認できません。");
    });

    it("distinguishes validation runs, both targets, invalid state and missing state", () => {
      const runs = evidence("validation-evidence-persistence-unavailable", "Encrypted evidence storage is unavailable for validation runs.");
      const both = evidence(
        "validation-evidence-persistence-unavailable",
        "Encrypted evidence storage is unavailable for validation runs and session summaries."
      );
      const invalid = evidence("validation-evidence-persistence-unavailable", "Encrypted evidence storage status is invalid.");
      const missing = evidence("validation-evidence-persistence-unavailable", "Encrypted evidence storage status is unavailable.");
      expect(runs).toContain("検証の記録");
      expect(runs).not.toContain("セッションの概要");
      expect(both).toContain("検証の記録とセッションの概要");
      expect(invalid).toBe("暗号化証跡ストレージの状態が不正です。");
      expect(missing).toBe("暗号化証跡ストレージの状態を確認できません。");
      expect(new Set([runs, both, invalid, missing]).size).toBe(4);
    });

    it("localizes the real evidence persistence summaries end to end", () => {
      const snapshot = createEvidencePersistenceSnapshot({
        validationRuns: createEvidenceHistoryPersistence({ status: "ready" }),
        sessionSummaries: createEvidenceHistoryPersistence({ status: "unavailable" })
      });
      expect(evidence("validation-evidence-persistence-unavailable", snapshot.summary)).toContain("セッションの概要");

      const loading = createEvidencePersistenceSnapshot({
        validationRuns: createEvidenceHistoryPersistence({ status: "loading" }),
        sessionSummaries: createEvidenceHistoryPersistence({ status: "ready" })
      });
      expectCleanJapanese(evidence("validation-evidence-persistence-loading", loading.summary));

      const pending = createEvidencePersistenceSnapshot({
        validationRuns: createEvidenceHistoryPersistence({ status: "ready", pendingCount: 2 }),
        sessionSummaries: createEvidenceHistoryPersistence({ status: "ready", pendingCount: 1 })
      });
      expect(evidence("validation-evidence-persistence-pending", pending.summary)).toBe(
        "証跡 3 件が、暗号化保存と読み戻しの確認を待っています。"
      );
      for (const action of [snapshot.action, loading.action, pending.action]) {
        expectCleanJapanese(
          localizePreflightIssue({ ...preflightIssue("validation-evidence-persistence-unavailable", ""), recommendation: action })
            .recommendation,
          action
        );
      }
    });

    it("keeps unknown details for known conditions", () => {
      expect(evidence("validation-evidence-persistence-unavailable", "Keychain access was denied.")).toBe(
        "暗号化証跡ストレージを利用できません: Keychain access was denied."
      );
      expect(evidence("validation-evidence-persistence-loading", "Decrypting 12 archived runs.")).toContain(
        "Decrypting 12 archived runs."
      );
      expect(evidence("validation-evidence-persistence-pending", "Waiting for iCloud sync.")).toContain("Waiting for iCloud sync.");
    });
  });

  describe("public launch checklist blockers", () => {
    const blockedReport = (message: string) => {
      const blocker = {
        code: "youtube-transition-live-public-checklist-blocked",
        severity: "block" as const,
        label: "Public checklist",
        message,
        recommendation: "Reposition the camera/lighting and confirm tracking stays stable before starting a production stream."
      };
      return {
        canProceed: false,
        status: "blocked" as const,
        summary: "Live transition blocked by 1 issue.",
        primaryAction: "Resolve blocked YouTube lifecycle checks before continuing.",
        blocks: [blocker],
        warnings: [],
        issues: [blocker]
      };
    };

    it("keeps the specific blocker label and cause, not only the count", () => {
      const report = blockedReport(
        "Public launch checklist still has 1 public visibility blocker: Avatar tracking: Native face tracking is enabled, but the latest face state is lost."
      );
      const localized = localizePlatformPublishingPreflight(report);
      expect(localized.blocks[0]?.message).toBe(
        "公開前チェックリストに、公開を妨げる項目が 1 件残っています: アバター追跡: ネイティブのフェイストラッキングは有効ですが、最新の顔の状態を見失っています。"
      );
      expect(localizePlatformPublishingPreflightBlockMessage(report)).toContain("最新の顔の状態を見失っています");
    });

    it("keeps unknown blocker labels and details verbatim", () => {
      const message = localizePlatformPublishingPreflight(
        blockedReport("Public launch checklist still has 3 public visibility blockers: Brand new item: Something specific failed at step 4.")
      ).blocks[0]?.message;
      expect(message).toBe(
        "公開前チェックリストに、公開を妨げる項目が 3 件残っています: Brand new item: Something specific failed at step 4."
      );
      const knownLabel = localizePlatformPublishingPreflight(
        blockedReport("Public launch checklist still has 2 public visibility blockers: Chat readout: Platform chat is reconnecting (attempt 3).")
      ).blocks[0]?.message;
      expect(knownLabel).toBe(
        "公開前チェックリストに、公開を妨げる項目が 2 件残っています: コメント読み上げ: Platform chat is reconnecting (attempt 3)."
      );
    });

    it("keeps the whole message when the upstream format changes", () => {
      const message = localizePlatformPublishingPreflight(blockedReport("Checklist blocked by Engine state: encoder offline.")).blocks[0]
        ?.message;
      expect(message).toContain("Checklist blocked by Engine state: encoder offline.");
      expectCleanJapanese(message ?? "");
    });
  });

  describe("other dynamic codes keep their detail when the expected wording does not match", () => {
    it("never collapses fixed-table codes when upstream sends a different message", () => {
      expect(localizeReadinessIssueMessage(issue("stream-key-required", "Stream key is required for Twitch ingest."))).toContain(
        "Stream key is required for Twitch ingest."
      );
      expect(
        localizeDiagnosticCheck({ code: "endpoint-invalid", status: "fail", label: "Endpoint", message: "Host contains spaces." }).message
      ).toContain("Host contains spaces.");
      expect(
        localizeDiagnosticCheck({ code: "native-runtime-stale", status: "warn", label: "Native runtime", message: "Stale by 9000 ms." }).message
      ).toContain("Stale by 9000 ms.");
      expect(
        localizePlatformPublishingPreflightIssue({
          code: "youtube-transition-live-ingest-inactive",
          severity: "block",
          label: "Ingest",
          message: "YouTube ingest is not active (streamStatus=inactive).",
          recommendation: ""
        }).message
      ).toContain("streamStatus=inactive");
      expect(
        localizePreflightIssue({
          ...preflightIssue("chat-platform-connection-failed", "WebSocket closed with code 4001.", "Platform chat"),
          area: "chat" as const
        }).message
      ).toBe("配信先チャットの接続に失敗しました: WebSocket closed with code 4001.");
      expect(
        localizePreflightIssue({
          ...preflightIssue("publishing-youtube-privacy-mismatch", "Privacy differs: dashboard=private.", "YouTube privacy"),
          area: "publishing" as const
        }).message
      ).toContain("dashboard=private");
    });

    it("never emits a sentence-final mark before the detail separator", () => {
      const detail = "Unexpected upstream detail.";
      const outputs = [
        ...Object.keys({ "stream-key-required": 1, "scene-empty": 1, "face-tracking-not-production-ready": 1, "protocol-mismatch": 1 }).map(
          (code) => localizeReadinessIssueMessage(issue(code, detail))
        ),
        ...["engine-preparing", "engine-stopping", "endpoint-invalid", "native-runtime-unavailable", "native-runtime-congested"].map(
          (code) => localizeDiagnosticCheck({ code, status: "warn", label: "Engine", message: detail }).message
        ),
        ...["engine-live", "validation-evidence-persistence-loading", "chat-reader-disabled", "avatar-face-tracking-not-production-ready"].map(
          (code) => localizePreflightIssue(preflightIssue(code, detail)).message
        )
      ];
      for (const output of outputs) {
        expect(output).toContain(detail);
        expect(output).not.toMatch(/。:/);
        expectCleanJapanese(output);
      }
    });

    it("keeps unknown Cubism unsafe-reference reasons", () => {
      const message = localizeReadinessIssueMessage(
        issue("scene-live2d-model3-unsafe-reference", 'Texture reference "a.png" uses a forbidden drive letter.')
      );
      expect(message).toContain("uses a forbidden drive letter");
    });
  });
});

describe("Exact-upstream-match invariant: no partial match drops, truncates, or fabricates information", () => {
  const preflightIssue = (code: string, message: string, label = "Broadcast mixer") => ({
    code,
    severity: "warning" as const,
    area: "audio" as const,
    label,
    message,
    recommendation: "Unmute the mic channel if the stream should include your voice."
  });
  const diagnosticMessage = (code: string, message: string, label = "Native runtime") =>
    localizeDiagnosticCheck({ code, status: "warn", label, message }).message;

  it.each([
    ["native-runtime-live2d-render-latency", "Native Live2D rendering reached 1000.5 ms; keep render attempts at or below 1000 ms."],
    ["native-runtime-vrm-render-latency", "Native VRM rendering reached 1000.5 ms; keep render attempts at or below 1000 ms."]
  ])("keeps a decimal render latency verbatim for %s", (code, raw) => {
    const message = diagnosticMessage(code, raw);
    expect(message).toContain("1000.5 ms");
    expect(message).not.toContain("長時間");
    expect(message).toMatch(japanese);
  });

  it("keeps the full source name when it contains the template's own words", () => {
    const raw = "猫 uses a custom avatar uses a https VRM URI; production mobile rendering needs a local VRM package.";
    const message = localizeReadinessIssueMessage(issue("scene-vrm-model-remote", raw));
    expect(message).toContain("猫 uses a custom avatar");
    expect(message).toContain("https");
    const live2d = localizeReadinessIssueMessage(
      issue(
        "scene-live2d-model-json-remote",
        "猫 uses a custom avatar uses a https model3.json URI; production mobile rendering needs a local model package."
      )
    );
    expect(live2d).toContain("猫 uses a custom avatar");
  });

  it("never injects a hardcoded bitrate threshold for a non-upstream high-frame-rate message", () => {
    const message = localizeReadinessIssueMessage(
      issue("quality-high-frame-rate-bitrate", "60 fps requires 6000 kbps on this encoder.")
    );
    expect(message).toContain("6000 kbps");
    expect(message).not.toContain("4500");
    expect(
      localizeReadinessIssueMessage(issue("quality-high-frame-rate-bitrate", "50/60 fps streams usually need at least 4500 kbps."))
    ).toBe("50/60 fps の配信には、通常 4500 kbps 以上が必要です。");
  });

  it("preserves trailing text after a face tracking template", () => {
    const raw = "Face tracking is ready with 1 prepared PNGTuber source. Camera stale.";
    expect(localizeFaceTrackingText(raw)).toContain("Camera stale.");
    expect(localizeReadinessIssueMessage(issue("face-tracking-not-production-ready", raw))).toContain("Camera stale.");
    expect(diagnosticMessage("face-tracking-needs-attention", raw, "Face tracking")).toContain("Camera stale.");
    expect(localizeFaceTrackingText("Face tracking is ready with 1 prepared PNGTuber source.")).toBe(
      "フェイストラッキングの準備ができています。準備済みの PNGTuber ソース 1 件に対応しています。"
    );
  });

  it("preserves a non-upstream broadcast-mixer-mic-muted message in preflight and diagnostics", () => {
    const raw = "USB microphone disconnected.";
    expect(localizePreflightIssue(preflightIssue("broadcast-mixer-mic-muted", raw)).message).toContain(raw);
    expect(diagnosticMessage("broadcast-mixer-mic-muted", raw, "Broadcast mixer")).toContain(raw);
  });

  it("still translates the exact upstream broadcast mixer sentence and keeps its summary", () => {
    const raw = "The mic channel is muted or set to zero in the broadcast mix. Mic 0%, App audio 100%.";
    const preflight = localizePreflightIssue(preflightIssue("broadcast-mixer-mic-muted", raw)).message;
    const diagnostic = diagnosticMessage("broadcast-mixer-mic-muted", raw, "Broadcast mixer");
    for (const message of [preflight, diagnostic]) {
      expect(message).toContain("配信ミックスで、マイクのチャンネルがミュートまたは 0 になっています。");
      expect(message).toContain("Mic 0%, App audio 100%.");
    }
  });

  it.each([
    ["scene-vrm-glb-magic", "VRM file must start with the binary glTF GLB magic header.", "VRM ファイルは glTF の GLB マジックヘッダーで始まる必要があります。"],
    ["scene-live2d-model3-moc-missing", "Cubism model3.json is missing FileReferences.Moc.", "Cubism model3.json に FileReferences.Moc がありません。"],
    ["mic-gain-hot", "Mic input gain is very high and may clip.", "マイク入力ゲインが高すぎて、音が割れる可能性があります。"],
    [
      "scene-complexity-chat-overlay-count",
      "3 visible chat overlays are enabled. Use one primary chat source for public streams unless the duplicate overlays are physically validated.",
      "表示中のコメントオーバーレイが 3 件あります。実機で検証済みでない限り、公開配信ではコメント表示を 1 つにしてください。"
    ]
  ])("translates the exact upstream message for %s", (code, raw, expected) => {
    expect(localizeReadinessIssueMessage(issue(code, raw))).toBe(expected);
  });

  it.each([
    ["scene-vrm-glb-magic", "VRM file must start with the binary glTF GLB magic header."],
    ["scene-live2d-model3-moc-missing", "Cubism model3.json is missing FileReferences.Moc."],
    ["mic-gain-hot", "Mic input gain is very high and may clip."],
    ["quality-video-bitrate", "Video bitrate must stay between 900 and 12000 kbps."],
    [
      "scene-complexity-total-source-count",
      "30 scene sources are configured. Keep mobile production scenes at 24 sources or fewer unless physical validation proves the target devices remain stable."
    ],
    ["scene-chat-overlay-layout-risk", "Chat A, Chat B may clip comments or render unreadably on mobile output."],
    ["scene-vrm-mesh-primitive-budget", "VRM model has 42 mesh primitives; reduce mesh splits/material slots before mobile physical validation."]
  ])("preserves an arbitrary trailing suffix on %s", (code, raw) => {
    const suffix = " Extra detail 7.25 ms.";
    const message = localizeReadinessIssueMessage(issue(code, `${raw}${suffix}`));
    expect(message).toContain(suffix.trim());
    expect(message).toMatch(japanese);
  });

  it.each([
    ["native-runtime-congested", "Native publisher is congested with 3/10 queued items.", "Native runtime"],
    ["native-runtime-continuity-warming-up", "Native media continuity watchdog is warming up for 1500 ms.", "Native runtime"],
    ["telemetry-fps-low", "Current FPS is below target (30).", "FPS"],
    ["telemetry-bitrate-low", "Current bitrate is below 75% of target video bitrate (3375 kbps).", "Bitrate"],
    ["scene-visible", "2 visible sources ready.", "Scene"]
  ])("preserves an arbitrary trailing suffix on diagnostic %s", (code, raw, label) => {
    const message = diagnosticMessage(code, `${raw} Extra detail.`, label);
    expect(message).toContain("Extra detail.");
  });

  it("keeps decimal measured values verbatim", () => {
    expect(diagnosticMessage("telemetry-fps-idle", "29.97 fps target configured.", "FPS")).toBe("目標は 29.97 fps です。");
    expect(diagnosticMessage("native-runtime-continuity-warming-up", "Native media continuity watchdog is warming up for 1500.5 ms.")).toContain(
      "1500.5 ms"
    );
    expect(localizeFaceTrackingText("Native face tracking runtime is stale by 812.5 ms.")).toContain("812.5 ms");
  });
});

describe("reviewer blocker regressions", () => {
  const startReport = () => {
    const profile = createDefaultStudioProfile();
    return createStreamStartPreflightReport({
      readiness: createReadinessReport(createDefaultScene(), profile),
      streamStatus: "idle",
      profile
    });
  };

  const publishingReport = () =>
    createYouTubeBroadcastTransitionPreflightReport({
      profile: createDefaultStudioProfile(),
      transitionStatus: "live",
      streamStatus: "idle",
      now: new Date("2026-06-23T00:05:00.000Z")
    });

  it("blocker 1: keeps custom summary and primaryAction verbatim and still translates upstream templates", () => {
    const custom = {
      ...startReport(),
      canStart: true,
      status: "ready" as const,
      summary: "Launch preflight is ready. Backup offline.",
      primaryAction: "Check backup first.",
      blocks: [],
      warnings: [],
      issues: []
    };
    expect(localizePreflightSummary(custom)).toBe("Launch preflight is ready. Backup offline.");
    expect(localizePreflightPrimaryAction(custom)).toBe("Check backup first.");
    const localizedCustom = localizeStreamStartPreflight(custom);
    expect(localizedCustom.summary).toBe("Launch preflight is ready. Backup offline.");
    expect(localizedCustom.primaryAction).toBe("Check backup first.");

    const ready = { ...custom, summary: "Launch preflight is ready.", primaryAction: "Start the stream when you are ready." };
    expect(localizePreflightSummary(ready)).toBe("配信開始前チェックは完了しています。");
    expect(localizePreflightPrimaryAction(ready)).toBe("準備ができたら配信を開始してください。");

    const blocked = startReport();
    expect(blocked.status).toBe("blocked");
    expect(localizePreflightSummary(blocked)).toBe(`配信開始前の要対応が ${blocked.blocks.length} 件あります。`);
    expectCleanJapanese(localizePreflightPrimaryAction(blocked), blocked.primaryAction);
    expect(localizePreflightPrimaryAction({ ...blocked, primaryAction: "Check backup first." })).toBe("Check backup first.");
    expect(localizePreflightSummary({ ...blocked, summary: "1 launch blocks before Go Live." })).toBe(
      "1 launch blocks before Go Live."
    );

    const publishing = publishingReport();
    expect(publishing.status).toBe("blocked");
    expectCleanJapanese(localizePlatformPublishingPreflight(publishing).summary, publishing.summary);
    expectCleanJapanese(localizePlatformPublishingPreflight(publishing).primaryAction, publishing.primaryAction);
    const customPublishing = localizePlatformPublishingPreflight({
      ...publishing,
      summary: "Live transition is ready. Backup offline.",
      primaryAction: "Check backup first."
    });
    expect(customPublishing.summary).toBe("Live transition is ready. Backup offline.");
    expect(customPublishing.primaryAction).toBe("Check backup first.");
  });

  it("blocker 2: preserves a leading full-width space in the scene-vrm-model-remote name", () => {
    const text = localizeReadinessIssueMessage(
      issue("scene-vrm-model-remote", "　猫 uses a https VRM URI; production mobile rendering needs a local VRM package.")
    );
    expect(text.startsWith("　猫")).toBe(true);
    expect(japanese.test(text.replace("　猫", ""))).toBe(true);
    expect(text).not.toContain("uses a https VRM URI");
  });

  it("blocker 3: leaves unknown engine codes untouched and still translates allowlisted engine codes", () => {
    const unknown = { code: "engine-new", status: "fail" as const, label: "Engine", message: "Streaming engine state is live." };
    expect(localizeDiagnosticCheck(unknown)).toEqual(unknown);
    expect(
      localizeDiagnosticCheck({ code: "engine-live", status: "pass", label: "Engine", message: "Streaming engine state is live." })
        .message
    ).toBe("配信エンジンの状態: 配信中");
    expect(
      localizeDiagnosticCheck({ code: "engine-idle", status: "pass", label: "Engine", message: "Streaming engine state is live." })
        .message
    ).toBe("Streaming engine state is live.");
  });

  it("blocker 4: localizes real upstream block messages and keeps unrecognized details verbatim", () => {
    const start = startReport();
    expect(formatStreamStartPreflightBlockMessage(start).startsWith("Launch preflight blocked: ")).toBe(true);
    const startJa = localizeStreamStartPreflightBlockMessage(start);
    expect(startJa.startsWith("配信開始前チェックで停止しました: ")).toBe(true);
    expect(startJa).not.toContain("Launch preflight blocked");

    const publishing = publishingReport();
    expect(formatPlatformPublishingPreflightBlockMessage(publishing).startsWith("Platform publishing preflight blocked: ")).toBe(
      true
    );
    const publishingJa = localizePlatformPublishingPreflightBlockMessage(publishing);
    expect(publishingJa.startsWith("配信先の公開前チェックで停止しました: ")).toBe(true);
    expect(publishingJa).not.toContain("Platform publishing preflight blocked");

    const detail = "　Custom upstream detail with id-42.";
    const unknownStart = {
      ...start,
      blocks: [{ ...start.blocks[0]!, code: "custom-unknown-block", label: "Custom", message: detail }]
    };
    expect(localizeStreamStartPreflightBlockMessage(unknownStart)).toBe(`配信開始前チェックで停止しました: ${detail}`);
    const unknownPublishing = {
      ...publishing,
      blocks: [{ ...publishing.blocks[0]!, code: "custom-unknown-block", label: "Custom", message: detail }]
    };
    expect(localizePlatformPublishingPreflightBlockMessage(unknownPublishing)).toBe(
      `配信先の公開前チェックで停止しました: ${detail}`
    );
  });
});

describe("R5 reviewer blockers: render-time status localization with redaction", () => {
  const readAppSource = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
  const startFailure = (message: string): string => createFailedStreamOperation("start", new Error(message)).message;

  const defaultStartPreflight = () => {
    const profile = createDefaultStudioProfile();
    return createStreamStartPreflightReport({
      readiness: createReadinessReport(createDefaultScene(), profile),
      streamStatus: "idle",
      profile
    });
  };

  const publicStart = () => {
    const profile: StudioProfile = {
      ...createDefaultStudioProfile(),
      platformPublishing: { ...createDefaultStudioProfile().platformPublishing, privacyStatus: "public" }
    };
    const scene = createDefaultScene();
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: initialStreamState.health
    });
    const preflight = createStreamStartPreflightReport({ readiness, streamStatus: "idle", profile });
    return { profile, diagnostics, preflight };
  };

  const publicLaunchLockChecklist = () => {
    const { profile, diagnostics, preflight } = publicStart();
    return createPublicLaunchChecklist({
      preflight,
      diagnostics,
      platformPublishingFreshness: assessPlatformPublishingFreshness(diagnostics.platformPublishing),
      profile
    });
  };

  const publishingBlockedReport = () =>
    createYouTubeBroadcastTransitionPreflightReport({
      profile: createDefaultStudioProfile(),
      transitionStatus: "live",
      streamStatus: "idle",
      now: new Date("2026-06-23T00:05:00.000Z")
    });

  it("keeps App and MobileApp state English: no localization import or localized status strings", () => {
    for (const path of ["../app/App.tsx", "../mobile/MobileApp.tsx"]) {
      const source = readAppSource(path);
      expect(source, path).not.toContain("japaneseDisplayMessages");
      expect(source, path).not.toContain("LocalizedDisplayError");
      expect(source, path).not.toContain("localizeDisplayedErrorText");
      expect(source, path).not.toContain("配信開始前チェックで停止しました");
      expect(source, path).not.toContain("配信先の公開前チェックで停止しました");
      expect(source, path).toContain("setOperationStatus(failed);");
      expect(source, path).toContain("setPlatformPublishingStatus(toErrorMessage(error));");
      expect(source, path).toContain("throw new Error(formatStreamStartPreflightBlockMessage(");
      expect(source, path).toContain("throw new Error(formatPlatformPublishingPreflightBlockMessage(preflight));");
    }
  });

  it("localizes the real Start failed: Launch preflight blocked message and keeps every blocker", () => {
    const message = startFailure(formatStreamStartPreflightBlockMessage(defaultStartPreflight()));
    expect(message).toBe("Start failed: Launch preflight blocked: Stream key is required.");
    expect(localizeDisplayStatusMessage(message)).toBe(
      "配信開始に失敗しました: 配信開始前チェックで停止しました: ストリームキーを入力してください。"
    );

    const publicPreflight = publicStart().preflight;
    const multi = startFailure(formatStreamStartPreflightBlockMessage(publicPreflight));
    expect(multi).toMatch(/^Start failed: Launch preflight blocked: Stream key is required\.; .+ \(\+\d+ more\)$/);
    const localized = localizeDisplayStatusMessage(multi);
    expect(localized.startsWith("配信開始に失敗しました: 配信開始前チェックで停止しました: ストリームキーを入力してください。 / ")).toBe(
      true
    );
    expect(localized.split(" / ")).toHaveLength(Math.min(3, publicPreflight.blocks.length));
    expect(localized).toMatch(/\(ほか \d+ 件\)$/);
    expect(localized).not.toContain("Start failed");
    expect(localized).not.toContain("Launch preflight blocked");
  });

  it("localizes Platform publishing preflight blocked messages, bare and behind an action prefix", () => {
    const message = formatPlatformPublishingPreflightBlockMessage(publishingBlockedReport());
    expect(message.startsWith("Platform publishing preflight blocked: ")).toBe(true);
    const localized = localizeDisplayStatusMessage(message);
    expect(localized.startsWith("配信先の公開前チェックで停止しました: ")).toBe(true);
    expect(localized).toContain("YouTube の配信枠が選択されていません。");
    expect(localized).not.toContain("Platform publishing preflight blocked");
    expect(localizeDisplayStatusMessage(`YouTube transition failed: ${message}`)).toBe(`YouTube transition に失敗しました: ${localized}`);
    expect(localizeDisplayStatusMessage(startFailure(message))).toBe(`配信開始に失敗しました: ${localized}`);
  });

  it("localizes the public launch lock start failure, keeps blocker details, and redacts secrets inside them", () => {
    const checklist = publicLaunchLockChecklist();
    expect(checklist.startLock.blocked).toBe(true);
    const message = startFailure(formatPublicLaunchChecklistBlockMessage(checklist));
    expect(message.startsWith("Start failed: Public launch lock blocked: Destination and scene: Stream key is required.")).toBe(true);
    const localized = localizeDisplayStatusMessage(message);
    expect(localized.startsWith("配信開始に失敗しました: 公開開始ロックで停止しました: 配信先とシーン: ストリームキーを入力してください。")).toBe(
      true
    );
    expect(localized).toContain("アバター追跡: ");
    expect(localized).toContain("配信先ダッシュボード: ");
    expect(localized).not.toContain("Public launch lock blocked");

    const secretDetail = message.replace(
      "Stream key is required.",
      "Ingest rejected rtmp://a.rtmp.youtube.com/live2/abcd-efgh-ijkl-mnop access_token=DEMO."
    );
    const redacted = localizeDisplayStatusMessage(secretDetail);
    expect(redacted.startsWith("配信開始に失敗しました: 公開開始ロックで停止しました: 配信先とシーン: Ingest rejected ")).toBe(true);
    expect(redacted).not.toContain("DEMO");
    expect(redacted).not.toContain("abcd-efgh-ijkl-mnop");
  });

  it("falls back to a Japanese prefix with the redacted detail for unknown start failures", () => {
    expect(localizeDisplayStatusMessage("Start failed: Native publisher said Bearer abc.def")).toBe(
      "配信開始に失敗しました: Native publisher said Bearer [redacted]"
    );
    expect(localizeDisplayStatusMessage("Stop failed: Engine timeout.")).toBe("配信停止に失敗しました: Engine timeout.");
    expect(localizeDisplayStatusMessage("Starting stream")).toBe("配信を開始しています");
    const unknown = localizeDisplayStatusMessage("Upload rejected for rtmp://live.example.test/app/streamkey123456 ?key=SECRET");
    expect(unknown).not.toContain("streamkey123456");
    expect(unknown).not.toContain("SECRET");
    expect(localizeDisplayStatusMessage("YouTube broadcast moved to live.")).toBe("YouTube broadcast moved to live.");
  });

  it("does not mutate the status text it is given", () => {
    const status = Object.freeze({ kind: "error" as const, action: "start" as const, message: "Start failed: access_token=DEMO" });
    expect(localizeDisplayStatusMessage(status.message)).toBe("配信開始に失敗しました: access_token=[redacted]");
    expect(status.message).toBe("Start failed: access_token=DEMO");
  });

  it("redacts chat-platform-connection-failed details in both preflight and diagnostic localization", () => {
    const issue = {
      code: "chat-platform-connection-failed",
      severity: "warning" as const,
      area: "chat" as const,
      label: "Platform chat",
      message: "access_token=DEMO",
      recommendation: "Reconnect platform chat."
    };
    const preflight = localizePreflightIssue(issue as Parameters<typeof localizePreflightIssue>[0]);
    expect(preflight.message.startsWith("配信先チャットの接続に失敗しました: ")).toBe(true);
    expect(preflight.message).not.toContain("DEMO");
    const check = localizeDiagnosticCheck({
      code: "chat-platform-connection-failed",
      status: "warn",
      label: "Platform chat",
      message: "access_token=DEMO"
    });
    expect(check.message).not.toContain("DEMO");
  });

  it("redacts Bearer tokens and RTMP stream-key URLs on unknown-code passthrough paths", () => {
    const secretText = "Socket closed: Bearer abc.def via rtmps://live.example.test/app/live_123456789_abcdefghij";
    const preflight = localizePreflightIssue({
      code: "custom-unknown-block",
      severity: "block",
      area: "engine",
      label: "Custom",
      message: secretText,
      recommendation: secretText
    } as Parameters<typeof localizePreflightIssue>[0]);
    const check = localizeDiagnosticCheck({ code: "custom-unknown", status: "fail", label: "Custom", message: secretText });
    const engineCheck = localizeDiagnosticCheck({ code: "engine-new", status: "fail", label: "Engine", message: secretText });
    const publishing = localizePlatformPublishingPreflightIssue({
      code: "custom-unknown",
      severity: "block",
      label: "Custom",
      message: secretText,
      recommendation: secretText
    });
    for (const text of [
      preflight.message,
      preflight.recommendation,
      check.message,
      engineCheck.message,
      publishing.message,
      publishing.recommendation,
      localizeFaceTrackingText(secretText),
      localizeReadinessIssueMessage(issue("custom-unknown", secretText)),
      localizeQualityIncidentSummary(secretText),
      localizeDisplayStatusMessage(secretText)
    ]) {
      expect(text).not.toContain("abc.def");
      expect(text).not.toContain("live_123456789_abcdefghij");
      expect(text).toContain("Bearer [redacted]");
    }
  });
});

describe("R6 reviewer blockers: case-insensitive Bearer, short RTMP keys, screen redaction, start-lock clauses", () => {
  const readScreenSource = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

  it("redacts bearer tokens regardless of case on chat-platform-connection-failed", () => {
    for (const message of ["bearer abc.def", "BEARER abc.def", "Bearer abc.def"]) {
      const issue = {
        code: "chat-platform-connection-failed",
        severity: "warning" as const,
        area: "chat" as const,
        label: "Platform chat",
        message,
        recommendation: "Reconnect platform chat."
      };
      const preflight = localizePreflightIssue(issue as Parameters<typeof localizePreflightIssue>[0]);
      expect(preflight.message).not.toContain("abc.def");
      const check = localizeDiagnosticCheck({
        code: "chat-platform-connection-failed",
        status: "warn",
        label: "Platform chat",
        message
      });
      expect(check.message).not.toContain("abc.def");
    }
  });

  it("redacts short RTMP/RTMPS stream keys but keeps single-segment ingest URLs intact", () => {
    for (const url of ["rtmps://example.org/app/abcd-efgh", "RTMP://example.org/app/abcd-efgh"]) {
      const text = redactDisplayText(`Connect failed: ${url}`);
      expect(text).not.toContain("abcd-efgh");
      expect(text).toContain("://example.org/app/[redacted]");
    }
    expect(redactDisplayText("Ingest: rtmps://a.rtmp.youtube.com/live2")).toBe("Ingest: rtmps://a.rtmp.youtube.com/live2");
    expect(localizeDisplayStatusMessage("Start failed: rtmps://example.org/app/abcd-efgh")).not.toContain("abcd-efgh");
  });

  it("exposes a display redaction helper that masks Bearer tokens in any case", () => {
    expect(redactDisplayText("Bearer abc.def")).not.toContain("abc.def");
    expect(redactDisplayText("bearer abc.def")).not.toContain("abc.def");
  });

  it("routes platform chat connection and public launch checklist text through redactDisplayText in both screens", () => {
    for (const path of ["../screens/StudioScreen.tsx", "../mobile/MobileStudioScreen.tsx"]) {
      const source = readScreenSource(path);
      expect(source).toContain("redactDisplayText(platformChatConnection.message)");
      expect(source.replaceAll("redactDisplayText(platformChatConnection.message)", "")).not.toContain(
        "{platformChatConnection.message}"
      );
      expect(source).toContain("redactDisplayText(item.detail)");
      expect(source).toContain("redactDisplayText(item.action)");
      expect(source).toContain("redactDisplayText(checklist.primaryAction)");
      expect(source).not.toMatch(/\{checklist\.primaryAction\}/);
    }
  });

  it("localizes known start-lock detail clauses even when the recommendation clause is unrecognized", () => {
    const detail = "Platform chat is disabled, so YouTube Live or Twitch comments will not be fetched for readout.";
    const action = "Ask the custom operator desk to confirm Bearer abc.def before launch.";
    const text = localizeDisplayStatusMessage(`Start failed: Public launch lock blocked: Chat readout: ${detail}. ${action}`);
    expect(text.startsWith("配信開始に失敗しました: 公開開始ロックで停止しました: ")).toBe(true);
    expect(text).toContain("配信先チャットが無効なため、読み上げ用に YouTube Live や Twitch のコメントを取得しません。");
    expect(text).not.toContain("Platform chat is disabled");
    expect(text).not.toContain("Chat readout");
    expect(text).toContain("Ask the custom operator desk to confirm Bearer [redacted] before launch.");
    expect(text).not.toContain("abc.def");
  });
});

describe("R7 display message regressions", () => {
  it.each([
    ["rtmp://host/app/123456789012%2Fprivate", "rtmp://host/app/[redacted]"],
    ["rtmp://host/app/key;secret", "rtmp://host/app/[redacted]"],
    ["rtmps://host/app/nested/key?query=secret&next=1#hash", "rtmps://host/app/[redacted]"],
    ["rtmps://host/app/[redacted]%2Fprivate", "rtmps://host/app/[redacted]"],
    ["rtmps://host/app/123456789012?query=secret。再試行してください。", "rtmps://host/app/[redacted]。再試行してください。"],
    ["rtmps://host/app/abc。再試行してください。", "rtmps://host/app/[redacted]。再試行してください。"],
    ['["rtmps://[::1]:1935/app/abc"]', '["rtmps://[::1]:1935/app/[redacted]"]'],
    ["rtmps://a.rtmp.youtube.com/live2", "rtmps://a.rtmp.youtube.com/live2"],
    ["rtmps://host/app?path=a/b", "rtmps://host/app?path=a/b"]
  ])("redacts the entire RTMP key while preserving delimiters in %s", (input, expected) => {
    expect(redactDisplayText(input)).toBe(expected);
    expect(redactDisplayText(expected)).toBe(expected);
  });

  it.each([
    ["rtmps://user:pw@host/app/abc", "rtmps://[redacted]@host/app/[redacted]"],
    ["rtmps://user:pw@[fe80::1%25en0]/app/abc", "rtmps://[redacted]@[fe80::1%25en0]/app/[redacted]"],
    ["RTMP://user:p%40w@host/app/abc", "RTMP://[redacted]@host/app/[redacted]"],
    ["http://user@host.example/path", "http://[redacted]@host.example/path"],
    ["https://user:p@ss@host.example/path", "https://[redacted]@host.example/path"],
    ["https://user:pa'ss(word)@host.example/path", "https://[redacted]@host.example/path"],
    ["https://user:[redacted]@host.example/path", "https://[redacted]@host.example/path"],
    ["ws://user:pw@host/chat", "ws://[redacted]@host/chat"],
    ["wss://user:pw@host/chat", "wss://[redacted]@host/chat"],
    ["custom+scheme://user:pw@host/path", "custom+scheme://[redacted]@host/path"],
    ["https://host/path@label", "https://host/path@label"]
  ])("redacts credentials in the URL authority in %s", (input, expected) => {
    expect(redactDisplayText(input)).toBe(expected);
    expect(redactDisplayText(expected)).toBe(expected);
  });

  it.each(["../screens/StudioScreen.tsx", "../mobile/MobileStudioScreen.tsx"])(
    "redacts health, incident, and session event messages at render time in %s",
    (path) => {
      const source = readFileSync(new URL(path, import.meta.url), "utf8");
      for (const message of ["snapshot.health.message", "incident.message", "event.message"]) {
        expect(source).toContain(`{redactDisplayText(${message})}`);
        expect(source).not.toContain(`{${message}}`);
      }
    }
  );

  it.each(["Ask operator.", "Ask operator to check bearer abc.def before launch. Then retry.", "Ask operator. ".repeat(10) + "Then retry."])(
    "localizes mixed start-lock clauses and preserves the recommendation %s",
    (action) => {
      const message = `Start failed: Public launch lock blocked: Platform dashboard: Custom failure; Mic FX monitor: Self-monitoring is enabled but muted.. ${action}`;
      expect(localizeDisplayStatusMessage(message)).toBe(
        `配信開始に失敗しました: 公開開始ロックで停止しました: 配信先ダッシュボード: Custom failure / マイクエフェクトのモニター: セルフモニターは有効ですが、ミュートされています。 ${action.replace("bearer abc.def", "Bearer [redacted]")}`
      );
    }
  );

  it("handles ten thousand nested checklist labels without losing the final detail", () => {
    const message = `Public launch lock blocked: ${"Chat readout: ".repeat(10_000)}foo`;
    const localized = localizeDisplayStatusMessage(message);
    expect(localized).toMatch(/^公開開始ロックで停止しました: コメント読み上げ: /);
    expect(localized).toMatch(/foo$/);
  });

  it("keeps unknown recommendation sentences and semicolons outside the checklist", () => {
    expect(localizeDisplayStatusMessage(
      "Public launch lock blocked: Mic FX monitor: Self-monitoring is enabled but muted.; Platform dashboard: Custom failure. Ask operator; then retry. Check the dashboard."
    )).toBe(
      "公開開始ロックで停止しました: マイクエフェクトのモニター: セルフモニターは有効ですが、ミュートされています。 / 配信先ダッシュボード: Custom failure. Ask operator; then retry. Check the dashboard."
    );
  });
});

describe("R8 display message redaction regressions", () => {
  it("redacts URL credentials containing square brackets", () => {
    const expected = "https://[redacted]@localhost/path";
    expect(redactDisplayText("https://user:p[abc]w@localhost/path")).toBe(expected);
    expect(redactDisplayText(expected)).toBe(expected);
  });

  it("redacts parentheses and square brackets in RTMP keys while preserving outer parentheses", () => {
    expect(redactDisplayText("rtmps://host/app/key(secret)tail")).toBe("rtmps://host/app/[redacted]");
    expect(redactDisplayText("(rtmps://host/app/key[secret](tail))")).toBe("(rtmps://host/app/[redacted])");
    expect(redactDisplayText("(rtmps://host/app/abc)")).toBe("(rtmps://host/app/[redacted])");
    expect(redactDisplayText("(rtmps://host/app/[redacted])")).toBe("(rtmps://host/app/[redacted])");
  });

  it("redacts query and Bearer values that start with a redaction marker", () => {
    expect(redactDisplayText("https://host/?token=[redacted]%2Fprivate")).toBe("https://host/?token=[redacted]");
    expect(redactDisplayText("https://host/?token=[redacted]")).toBe("https://host/?token=[redacted]");
    expect(redactDisplayText("Bearer [redacted]extra")).toBe("Bearer [redacted]");
    expect(redactDisplayText("Bearer [redacted]")).toBe("Bearer [redacted]");
  });
});
