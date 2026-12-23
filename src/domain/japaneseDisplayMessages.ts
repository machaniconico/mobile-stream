import type { ReadinessIssue } from "./readiness";
import type { StreamStartPreflightIssue, StreamStartPreflightReport } from "./streamStartPreflight";
import type { DiagnosticCheck, StreamDiagnostics } from "./streamDiagnostics";
import type { StreamQualityAdvisorAction, StreamQualityAdvisorRecommendation } from "./streamQualityAdvisor";
import type {
  PlatformPublishingPreflightIssue,
  PlatformPublishingPreflightReport
} from "./platformPublishingPreflight";
import type { PlatformQualityRecommendation } from "./platformQualityRecommendation";
import { redactSensitiveText } from "./sensitiveText";

/**
 * UI 表示専用の日本語化レイヤー。
 *
 * ドメイン層が返す英語メッセージ・診断コード・サポートバンドル JSON は一切変更しない。
 * 画面描画の直前にだけ呼び出し、未知のコードや想定外の文言は元の文字列へ安全に戻す。
 * すべて純粋関数で、入力オブジェクトは変更しない。
 */

// ---------------------------------------------------------------------------
// 共通ヘルパー
// ---------------------------------------------------------------------------

const nameBefore = (text: string, suffix: string): string | null =>
  text.endsWith(suffix) && text.length > suffix.length ? text.slice(0, text.length - suffix.length) : null;

/**
 * 正規表現のうち数値を捕まえるグループ(`(\d+)` / `(\d+(?:\.\d+)?)`)の番号を返す。
 * エスケープ文字と文字クラス `[...]` の中の括弧は数えない。
 */
const numericCaptureGroups = (source: string): number[] => {
  const groups: number[] = [];
  let group = 0;
  let inClass = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === "\\") {
      index += 1;
    } else if (inClass) {
      inClass = char !== "]";
    } else if (char === "[") {
      inClass = true;
    } else if (char === "(" && (source[index + 1] !== "?" || (source[index + 2] === "<" && !/[=!]/.test(source[index + 3] ?? "")))) {
      group += 1;
      if (source.startsWith("(\\d+)", index) || source.startsWith("(\\d+(?:\\.\\d+)?)", index)) {
        groups.push(group);
      }
    }
  }
  return groups;
};

/**
 * 上流は数値を `${number}`(= `String(number)`)で文へ埋め込む。数値グループがその形と完全に往復するときだけ一致とみなし、
 * `010`・`1.50`・`1.0` のような上流が出さない表記は不一致(null)にして、呼び出し側で原文を残させる。
 */
const execUpstream = (pattern: RegExp, text: string): RegExpExecArray | null => {
  const match = pattern.exec(text);
  if (!match) {
    return null;
  }
  return numericCaptureGroups(pattern.source).every((group) => {
    const value = match[group];
    return value === undefined || String(Number(value)) === value;
  })
    ? match
    : null;
};

const intAt = (text: string, pattern: RegExp, group = 1): string | null => {
  const match = execUpstream(pattern, text);
  return match?.[group] ?? null;
};

/**
 * 辞書の安全な参照。`__proto__` / `constructor` / `toString` など Object.prototype 由来のキーで
 * オブジェクトや関数を返さないよう、自身のプロパティだけを対象にする。
 */
const lookup = <T>(record: Record<string, T>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/** 上流は `join(", ")` で連結する。区切りの `, ` だけを置き換え、各要素の前後の空白(全角空白を含む)は残す。 */
const listJoin = (value: string): string => value.split(", ").join("、");

/**
 * 既知の英文に一致しない(=上流が個別の理由や対象を載せている可能性がある)メッセージを、
 * 日本語の見出しに原文の詳細を添えて返す。詳細を捨てて汎用文に丸めないための共通経路。
 */
/**
 * 画面に出す文字列の秘匿化。`redactSensitiveText`(サポートバンドルと同じ規則)に加え、
 * 表示では短い Bearer トークン(大文字小文字を問わない)・RTMP/RTMPS URL の末尾のストリームキー(パスが 2 段以上のとき、長さを問わない)・
 * `key` / `token` などのクエリ値・Twitch のストリームキー(`live_...`)も伏せる。
 * 原文を画面へ流す経路(詳細の添付・未知の文言の素通し)は、すべてここを通す。
 */
export const redactDisplayText = (text: string): string =>
  redactSensitiveText(
    text
      // Run before general redaction can split userinfo at an email-like substring or trim an RTMP key.
      .replace(/:\/\/[^/\s?#"`<>{}。、！？「」『』【】〈〉《》（）［］｛｝]+@/g, "://[redacted]@")
      .replace(
        /(\(?)\b(rtmps?:\/\/(?:\[redacted\]@)?(?:\[[a-z\d:.%_~-]+\](?::\d+)?|[^/\s?#@"'`<>()\[\]{}。、！？]+)\/[^/\s?#"'`<>()\[\]{}。、！？]+\/)([^\s"'`<>{}。、！？「」『』【】〈〉《》（）［］｛｝]+)/gi,
        (_match: string, opening: string, prefix: string, suffix: string) => {
          const hasOuterClose = opening && suffix.endsWith(")") && suffix.split(")").length > suffix.split("(").length;
          return `${opening}${prefix}[redacted]${hasOuterClose ? ")" : ""}`;
        }
      )
  )
    .replace(/\bBearer\s+(?:\[redacted\]|[A-Za-z0-9._~+/=-])+/gi, "Bearer [redacted]")
    .replace(/([?&#](?:key|token|sig|signature|password|secret)=)[^&#\s]+/gi, "$1[redacted]")
    .replace(/\blive_[A-Za-z0-9_]{6,}/g, "[redacted]");

const withDetail = (headJa: string, detail: string): string => {
  const head = headJa.replace(/。$/, "");
  // 空判定にだけ trim を使い、詳細そのものは原文のまま(秘匿化だけして)添える(先頭の全角空白なども残す)。
  return detail.trim() ? `${head}: ${redactDisplayText(detail)}` : `${head}。`;
};

/**
 * 不変条件: 固定の訳文は、上流の英文と完全一致したときだけ返す。
 * 一致しない場合は訳文を見出しにして原文をすべて添え、情報を捨てたり作ったりしない。
 */
const exactOrDetail = (message: string, expected: string, ja: string): string =>
  message === expected ? ja : withDetail(ja, message);

/**
 * 不変条件: テンプレートの訳文は、上流の英文テンプレート全体(`^...$`)に一致したときだけ返す。
 * 末尾に別の文が付くなど一致しない場合は、見出しに原文をすべて添える。
 */
const templated = (
  message: string,
  pattern: RegExp,
  render: (match: RegExpExecArray) => string,
  headJa: string
): string => {
  const match = execUpstream(pattern, message);
  return match ? render(match) : withDetail(headJa, message);
};

/** `${names}${suffix}` 形式の上流文。名前は省略せず全体を残し、形式が違えば原文を添える。 */
const withNames = (message: string, suffix: string, rest: string, headJa: string): string => {
  const name = nameBefore(message, suffix);
  return name !== null ? `${name}${rest}` : withDetail(headJa, message);
};

/**
 * コード固定の訳文を、上流の英文と完全一致したときだけ返す。
 * 一致しない場合(上流が別の理由・対象・詳細を載せてきた場合)、または英文が未登録の場合は、
 * 訳文を見出しにして原文を添え、詳細を捨てない。
 */
const verifiedByCode = (
  ja: Record<string, string>,
  en: Record<string, string>,
  code: string,
  message: string
): string | undefined => {
  const translated = lookup(ja, code);
  if (translated === undefined) {
    return undefined;
  }
  const expected = lookup(en, code);
  return expected !== undefined ? exactOrDetail(message, expected, translated) : withDetail(translated, message);
};

const platformLabelJa: Record<string, string> = {
  YouTube: "YouTube",
  Twitch: "Twitch"
};

const platformName = (value: string): string => lookup(platformLabelJa, value) ?? value;

// ---------------------------------------------------------------------------
// Readiness
// ---------------------------------------------------------------------------

const fixedReadinessMessages: Record<string, string> = {
  "server-url-required": "サーバー URL を入力してください。",
  "server-url-invalid": "サーバー URL は有効な RTMP または RTMPS の URL にしてください。",
  "server-url-protocol": "対応しているのは RTMP と RTMPS のみです。",
  "placeholder-endpoint": "配信前にサンプルのエンドポイントを実際の配信先へ置き換えてください。",
  "server-url-contains-stream-key":
    "サーバー URL にストリームキーが含まれているようです。取り込み先のエンドポイントだけを入力してください。",
  "rtmp-not-encrypted": "RTMP は暗号化されません。対応している配信先では RTMPS を使ってください。",
  "stream-key-required": "ストリームキーを入力してください。",
  "stream-key-control-char": "ストリームキーにタブや改行は含められません。",
  "stream-key-url": "ストリームキー欄に RTMP の URL が入っています。ストリームキーだけを貼り付けてください。",
  "stream-key-short": "ストリームキーが短すぎます。最後まで貼り付けられたか確認してください。",
  "mic-gain-hot": "マイク入力ゲインが高すぎて、音が割れる可能性があります。",
  "mic-monitor-speaker-feedback":
    "ヘッドホン専用モードを使わない場合、マイクモニターがスピーカーから回り込む可能性があります。",
  "mic-monitor-loud": "マイクモニターの音量が大きすぎます。",
  "quality-resolution-low": "解像度が 360p 未満です。配信先では映像がぼやけて見える可能性があります。",
  "scene-empty": "表示中のソースが 1 つ以上必要です。",
  "scene-no-screen": "表示中の画面キャプチャがありません。",
  "scene-live2d-preview":
    "Live2D を配信先に公開するには、iOS と Android のネイティブ Cubism レンダラーで検証済みである必要があります。",
  "scene-layered-rig-package-missing":
    "表示中のレイヤードリグにパッケージが準備されていないため、ネイティブ出力には描画されません。",
  "scene-vrm-preview": "VRM/VRoid はネイティブ描画に対応するまで、プレビュー描画のままです。",
  "scene-empty-image": "画像ソースに素材が選択されていません。",
  "face-tracking-not-production-ready": "フェイストラッキングは本番配信の準備ができていません。",
  "quality-twitch-24fps-validation":
    "24 fps はアプリ独自の取り込みモードで、Twitch 標準のプリセットではありません。非公開の取り込みで事前に検証してください。",
  "quality-twitch-video-bitrate": "映像ビットレートが Twitch の標準配信の目安 6000 kbps を超えています。",
  "quality-encoder-settings-not-applied": "エンコーダーの詳細設定は保存されますが、このビルドの配信には反映されません。配信はキーフレーム間隔 2 秒、Baseline、CBR、44.1 kHz ステレオで行われます。",
  "quality-twitch-keyframe-interval": "Twitch の目安ではキーフレーム間隔は 2 秒です。",
  "quality-twitch-bitrate-mode": "Twitch の目安ではレート制御は CBR です。",
  "quality-youtube-keyframe-interval": "YouTube の目安ではキーフレーム間隔は 2 秒が推奨です。",
  "quality-youtube-bitrate-mode": "YouTube の目安ではレート制御は CBR が推奨です。",
  "quality-twitch-audio-bitrate": "音声ビットレートが Twitch の標準配信の上限 160 kbps を超えています。",
  "quality-twitch-resolution": "出力解像度が Twitch の標準配信の目安 1920x1080 を超えています。",
  "quality-twitch-portrait-single-track":
    "縦向き出力は標準 RTMP の単一トラックです。Twitch のデュアルフォーマットや拡張配信は有効になりません。",
  "quality-youtube-mobile-resolution":
    "出力解像度が、アプリで検証済みのモバイル H.264 範囲 1920x1080 を超えています。"
};

/** readiness.ts / platformQualityRecommendation.ts が各コードで出す英文(完全一致の確認用)。 */
const fixedReadinessEnglish: Record<string, string> = {
  "server-url-required": "Server URL is required.",
  "server-url-invalid": "Server URL must be a valid RTMP or RTMPS URL.",
  "server-url-protocol": "Only RTMP and RTMPS endpoints are supported.",
  "placeholder-endpoint": "Replace the sample endpoint before going live.",
  "server-url-contains-stream-key":
    "Server URL appears to include a stream key. Put only the ingest endpoint in Server URL.",
  "rtmp-not-encrypted": "RTMP is unencrypted. Use RTMPS when the destination supports it.",
  "stream-key-required": "Stream key is required.",
  "stream-key-control-char": "Stream key cannot include tabs or line breaks.",
  "stream-key-url": "Stream key field contains a full RTMP URL. Paste only the stream key.",
  "stream-key-short": "Stream key looks unusually short. Confirm it was pasted completely.",
  "mic-gain-hot": "Mic input gain is very high and may clip.",
  "mic-monitor-speaker-feedback": "Mic monitor can feed back through speakers unless headphones-only mode is enabled.",
  "mic-monitor-loud": "Mic monitor volume is very high.",
  "quality-resolution-low": "Resolution is below 360p and may look soft on streaming platforms.",
  "scene-empty": "At least one visible source is required.",
  "scene-no-screen": "No visible screen capture source is enabled.",
  "scene-live2d-preview":
    "Live2D requires release-trusted native Cubism renderer proof on iOS and Android for platform-visible streams.",
  "scene-layered-rig-package-missing":
    "A visible layered-rig source has no prepared package and will not render in native output.",
  "scene-vrm-preview": "VRM/VRoid is still using the preview renderer until native VRM rendering lands.",
  "scene-empty-image": "An image source has no asset selected.",
  "quality-twitch-24fps-validation":
    "24 fps is an app custom-ingest mode, not a Twitch classic published preset; run a private ingest validation.",
  "quality-twitch-video-bitrate": "Twitch video bitrate exceeds the 6000 kbps classic broadcast guidance.",
  "quality-encoder-settings-not-applied": "Advanced encoder settings are saved but not applied by this build. The stream uses 2 second keyframes, Baseline profile, CBR, and 44.1 kHz stereo audio.",
  "quality-twitch-keyframe-interval": "Twitch guidance expects a 2 second keyframe interval.",
  "quality-twitch-bitrate-mode": "Twitch guidance expects CBR rate control.",
  "quality-youtube-keyframe-interval": "YouTube guidance recommends a 2 second keyframe interval.",
  "quality-youtube-bitrate-mode": "YouTube guidance recommends CBR rate control.",
  "quality-twitch-audio-bitrate": "Twitch audio bitrate exceeds the 160 kbps classic broadcast limit.",
  "quality-twitch-resolution": "Twitch output exceeds the 1920x1080 classic broadcast guidance.",
  "quality-twitch-portrait-single-track":
    "Portrait output is a single classic RTMP track; it does not enable Twitch Dual Format/Enhanced Broadcasting.",
  "quality-youtube-mobile-resolution": "YouTube output exceeds the app-tested mobile H.264 range of 1920x1080."
};

const live2dReferenceLabelJa: Record<string, string> = {
  Moc: "Moc",
  Texture: "テクスチャ",
  Expression: "表情",
  Motion: "モーション",
  Physics: "物理演算",
  Pose: "ポーズ",
  DisplayInfo: "表示情報"
};

const live2dUnsafeReasonJa: Record<string, string> = {
  "is empty": "が空です",
  "must be packaged locally, not referenced through a URI": "は URI 参照ではなく、パッケージ内のローカルファイルにしてください",
  "must be relative to the model3.json package": "は model3.json からの相対パスにしてください",
  "must not traverse outside the model package": "はモデルパッケージの外を指せません"
};

const localizeNativeCompositionSummary = (summary: string): string | null => {
  if (summary === "No visible sources are available for native publishing.") {
    return "ネイティブ配信に使える表示ソースがありません。";
  }
  if (summary === "Native publishing has no visible screen capture source; scene preview and native output can drift.") {
    return "表示中の画面キャプチャがないため、シーンのプレビューとネイティブ出力がずれる可能性があります。";
  }
  if (summary === "Native publishing is screen-only and does not require overlay composition.") {
    return "ネイティブ配信は画面のみで、オーバーレイ合成は不要です。";
  }
  if (summary === "The scene exceeds the native compositor limit of one visible Live2D overlay.") {
    return "ネイティブ合成で表示できる Live2D は 1 つまでです。シーンが上限を超えています。";
  }
  // nativeComposition.ts / streamDiagnostics.ts のテンプレート全体に一致したときだけ訳す。
  let match = execUpstream(/^(\d+) visible sources? are not covered by the current native RTMP compositor order or source support\.$/, summary);
  if (match) {
    return `表示中の ${match[1]} 件のソースが、現在のネイティブ合成の順序や対応範囲に含まれていません。`;
  }
  match =
    execUpstream(/^(\d+) visible overlay sources? are native-supported, but (\d+) native assets? need platform-local preparation before publishing\.$/,
      summary
    );
  if (match) {
    return `表示中のオーバーレイ ${match[1]} 件はネイティブ対応ですが、${match[2]} 件の素材を端末側で準備してから配信してください。`;
  }
  match = execUpstream(/^(\d+) visible overlay sources? are covered by the Android MediaProjection and iOS ReplayKit native compositors\.$/, summary);
  if (match) {
    return `表示中のオーバーレイ ${match[1]} 件は、Android MediaProjection と iOS ReplayKit のネイティブ合成で処理されます。`;
  }
  match = execUpstream(/^(\d+) visible VRM\/VRoid sources? are covered by retained native renderer proof\.$/, summary);
  if (match) {
    return `表示中の VRM/VRoid ${match[1]} 件は、保存済みのネイティブ描画の証跡でカバーされています。`;
  }
  return null;
};

const live2dReferenceLabels = "Moc|Texture|Expression|Motion|Physics|Pose|UserData|DisplayInfo";

const localizeLive2dModelIssue = (code: string, message: string): string | null => {
  // live2dModel.ts の英文と完全一致(テンプレートは `^...$` 全体一致)したときだけ訳し、それ以外は原文を添える。
  switch (code) {
    case "live2d-model-json-missing":
      return withNames(
        message,
        " has no Cubism model3.json URI.",
        " に Cubism model3.json の URI が設定されていません。",
        "Live2D ソースに Cubism model3.json の URI が設定されていません"
      );
    case "live2d-model-json-remote":
      return templated(
        message,
        /^(.+) uses a ([^\s;]+) model3\.json URI; production mobile rendering needs a local model package\.$/s,
        (match) =>
          `${match[1]} は ${match[2]} の model3.json URI を使っています。本番のモバイル描画にはローカルのモデルパッケージが必要です。`,
        "Live2D ソースがリモートの model3.json URI を使っています"
      );
    case "live2d-model-json-unsupported-uri":
      return templated(
        message,
        /^(.+) uses an unsupported (\S+) model3\.json URI\.$/s,
        (match) => `${match[1]} は未対応の ${match[2]} model3.json URI を使っています。`,
        "Live2D ソースが未対応の model3.json URI を使っています"
      );
    case "live2d-model-json-relative":
      return withNames(
        message,
        " uses a relative model3.json path that may not resolve inside the native renderer.",
        " の model3.json は相対パスです。ネイティブレンダラーで解決できない可能性があります。",
        "Live2D ソースの model3.json が相対パスです"
      );
    case "live2d-model3-invalid-json":
      return exactOrDetail(message, "Cubism model3.json must be a JSON object.", "Cubism model3.json は JSON オブジェクトである必要があります。");
    case "live2d-model3-version-missing":
      return exactOrDetail(message, "Cubism model3.json is missing a numeric Version field.", "Cubism model3.json に数値の Version がありません。");
    case "live2d-model3-version-unsupported":
      return exactOrDetail(
        message,
        "Cubism model3.json Version should be 3 or newer for the native Cubism renderer path.",
        "ネイティブ Cubism レンダラーでは model3.json の Version を 3 以上にしてください。"
      );
    case "live2d-model3-file-references-missing":
      return exactOrDetail(message, "Cubism model3.json is missing FileReferences.", "Cubism model3.json に FileReferences がありません。");
    case "live2d-model3-moc-missing":
      return exactOrDetail(message, "Cubism model3.json is missing FileReferences.Moc.", "Cubism model3.json に FileReferences.Moc がありません。");
    case "live2d-model3-moc-extension":
      return exactOrDetail(message, "FileReferences.Moc should point to a .moc3 file.", "FileReferences.Moc は .moc3 ファイルを指してください。");
    case "live2d-model3-textures-missing":
      return exactOrDetail(
        message,
        "Cubism model3.json must reference at least one texture.",
        "Cubism model3.json はテクスチャを 1 つ以上参照する必要があります。"
      );
    case "live2d-model3-texture-entry-invalid":
      return exactOrDetail(
        message,
        "Cubism texture references must be non-empty strings.",
        "Cubism のテクスチャ参照は空でない文字列にしてください。"
      );
    case "live2d-model3-texture-extension":
      return exactOrDetail(
        message,
        "Cubism textures should be PNG or JPEG files for native mobile renderer compatibility.",
        "ネイティブのモバイルレンダラーとの互換性のため、テクスチャは PNG か JPEG にしてください。"
      );
    case "live2d-model3-expressions-missing":
      return exactOrDetail(
        message,
        "No Live2D expression files are declared for expression buttons.",
        "表情ボタン用の Live2D 表情ファイルが宣言されていません。"
      );
    case "live2d-model3-expression-file-missing":
      return exactOrDetail(
        message,
        "One or more Live2D expressions are missing a File reference.",
        "File 参照のない Live2D 表情があります。"
      );
    case "live2d-model3-motions-missing":
      return exactOrDetail(message, "No Live2D motion files are declared.", "Live2D のモーションファイルが宣言されていません。");
    case "live2d-model3-motion-file-missing":
      return exactOrDetail(
        message,
        "One or more Live2D motions are missing a File reference.",
        "File 参照のない Live2D モーションがあります。"
      );
    case "live2d-model3-physics-missing":
      return exactOrDetail(message, "No Live2D physics file is declared.", "Live2D の物理演算ファイルが宣言されていません。");
    case "live2d-model3-duplicate-reference":
      return exactOrDetail(
        message,
        "Cubism model3.json references the same package file more than once.",
        "Cubism model3.json が同じパッケージファイルを複数回参照しています。"
      );
    case "live2d-model3-reference-extension":
      return templated(
        message,
        new RegExp(`^(${live2dReferenceLabels}) reference "(.*)" should end with (\\.[\\w.]+(?: or \\.[\\w.]+)*)\\.$`, "s"),
        (match) => {
          const label = lookup(live2dReferenceLabelJa, match[1] ?? "") ?? match[1];
          return `${label} の参照 "${match[2]}" は ${(match[3] ?? "").replace(/ or /g, " または ")} で終わる必要があります。`;
        },
        "Cubism の参照ファイルの拡張子が正しくありません"
      );
    case "live2d-model3-unsafe-reference": {
      const match = new RegExp(`^(${live2dReferenceLabels}) reference "(.*)" (.+)\\.$`, "s").exec(message);
      const reason = match ? lookup(live2dUnsafeReasonJa, match[3] ?? "") : undefined;
      if (!match || reason === undefined) {
        return withDetail("Cubism の参照ファイルのパスが安全ではありません", message);
      }
      const label = lookup(live2dReferenceLabelJa, match[1] ?? "") ?? match[1];
      return `${label} の参照 "${match[2]}" ${reason}。`;
    }
    default:
      return null;
  }
};

const localizeVrmModelIssue = (code: string, message: string): string | null => {
  // vrmModel.ts の英文と完全一致(テンプレートは `^...$` 全体一致)したときだけ訳し、それ以外は原文を添える。
  switch (code) {
    case "vrm-model-missing":
      return withNames(
        message,
        " has no VRM/GLB model URI.",
        " に VRM/GLB モデルの URI が設定されていません。",
        "VRM ソースに VRM/GLB モデルの URI が設定されていません"
      );
    case "vrm-model-remote":
      return templated(
        message,
        /^(.+) uses a ([^\s;]+) VRM URI; production mobile rendering needs a local VRM package\.$/s,
        (match) => `${match[1]} は ${match[2]} の VRM URI を使っています。本番のモバイル描画にはローカルの VRM パッケージが必要です。`,
        "VRM ソースがリモートの VRM URI を使っています"
      );
    case "vrm-model-unsupported-uri":
      return templated(
        message,
        /^(.+) uses an unsupported (\S+) VRM URI\.$/s,
        (match) => `${match[1]} は未対応の ${match[2]} VRM URI を使っています。`,
        "VRM ソースが未対応の VRM URI を使っています"
      );
    case "vrm-model-relative":
      return withNames(
        message,
        " uses a relative VRM path that may not resolve inside the native renderer.",
        " の VRM パスは相対パスです。ネイティブレンダラーで解決できない可能性があります。",
        "VRM ソースの VRM パスが相対パスです"
      );
    case "vrm-model-extension":
      return withNames(
        message,
        " model URI should point to a .vrm or .glb file.",
        " のモデル URI は .vrm または .glb ファイルを指してください。",
        "VRM ソースのモデル URI は .vrm または .glb ファイルを指してください"
      );
    case "vrm-glb-too-small":
      return exactOrDetail(
        message,
        "VRM file must be a binary glTF 2.0 GLB with a JSON chunk.",
        "VRM ファイルは JSON チャンクを含むバイナリ glTF 2.0 の GLB である必要があります。"
      );
    case "vrm-glb-magic":
      return exactOrDetail(
        message,
        "VRM file must start with the binary glTF GLB magic header.",
        "VRM ファイルは glTF の GLB マジックヘッダーで始まる必要があります。"
      );
    case "vrm-glb-version":
      return exactOrDetail(
        message,
        "VRM mobile rendering requires binary glTF 2.0 GLB files.",
        "VRM のモバイル描画にはバイナリ glTF 2.0 の GLB が必要です。"
      );
    case "vrm-glb-length-mismatch":
      return exactOrDetail(
        message,
        "GLB declared length does not match the file length.",
        "GLB に記載された長さとファイルの長さが一致しません。"
      );
    case "vrm-glb-size-large":
      return exactOrDetail(
        message,
        "VRM file is large for mobile live compositing; validate frame time and memory pressure on physical devices.",
        "VRM ファイルがモバイルのライブ合成には大きすぎます。実機でフレーム時間とメモリ負荷を確認してください。"
      );
    case "vrm-glb-json-chunk-missing":
      return exactOrDetail(message, "GLB first chunk must be the JSON chunk.", "GLB の先頭チャンクは JSON チャンクである必要があります。");
    case "vrm-glb-json-chunk-length":
      return exactOrDetail(message, "GLB JSON chunk length is invalid.", "GLB の JSON チャンクの長さが不正です。");
    case "vrm-glb-json-invalid":
      return exactOrDetail(message, "GLB JSON chunk must be valid JSON.", "GLB の JSON チャンクは有効な JSON である必要があります。");
    case "vrm-required-extension-unsupported":
      return templated(
        message,
        /^VRM model requires unsupported glTF extensions?: (.+)\.$/s,
        (match) => `VRM モデルが未対応の glTF 拡張を必須としています: ${listJoin(match[1] ?? "")}。`,
        "VRM モデルが未対応の glTF 拡張を必須としています"
      );
    case "vrm-extension-missing":
      return exactOrDetail(message, "GLB does not declare a VRM extension.", "GLB に VRM 拡張が宣言されていません。");
    case "vrm-humanoid-missing":
      return exactOrDetail(
        message,
        "VRM extension does not declare humanoid bone mappings.",
        "VRM 拡張にヒューマノイドのボーン対応が宣言されていません。"
      );
    case "vrm-expressions-missing":
      return exactOrDetail(
        message,
        "VRM extension does not declare expressions or blendshape groups.",
        "VRM 拡張に表情やブレンドシェイプのグループが宣言されていません。"
      );
    case "vrm-buffer-uri":
      return exactOrDetail(
        message,
        "VRM mobile rendering requires self-contained GLB binary buffers, not external or inline buffer URIs.",
        "VRM のモバイル描画には、外部やインラインの URI ではなく、GLB 内に収めたバイナリバッファが必要です。"
      );
    case "vrm-glb-bin-chunk-missing":
      return exactOrDetail(
        message,
        "VRM GLB declares binary buffers but does not include a BIN chunk.",
        "VRM の GLB はバイナリバッファを宣言していますが、BIN チャンクがありません。"
      );
    case "vrm-image-external-uri":
      return exactOrDetail(
        message,
        "VRM image textures should be embedded in the GLB for native mobile rendering.",
        "ネイティブのモバイル描画では、VRM の画像テクスチャを GLB に埋め込んでください。"
      );
    case "vrm-image-mime-unsupported":
      return exactOrDetail(
        message,
        "VRM image textures must be PNG or JPEG for the native renderer compatibility path.",
        "ネイティブレンダラーとの互換性のため、VRM の画像テクスチャは PNG か JPEG にしてください。"
      );
    case "vrm-mesh-primitive-budget":
      return templated(
        message,
        /^VRM model has (\d+) mesh primitives; reduce mesh splits\/material slots before mobile physical validation\.$/,
        (match) =>
          `VRM モデルのメッシュプリミティブが ${match[1]} 個。モバイルの実機検証の前に、メッシュ分割とマテリアルスロットを減らしてください。`,
        "VRM モデルのメッシュプリミティブが多すぎます"
      );
    case "vrm-skinned-mesh-budget":
      return templated(
        message,
        /^VRM model has (\d+) skinned mesh primitives; validate avatar frame time on target devices\.$/,
        (match) => `VRM モデルのスキンメッシュプリミティブが ${match[1]} 個。対象の端末でアバターのフレーム時間を確認してください。`,
        "VRM モデルのスキンメッシュプリミティブが多すぎます"
      );
    case "vrm-material-budget":
      return templated(
        message,
        /^VRM model has (\d+) materials; reduce material count for mobile live compositing stability\.$/,
        (match) =>
          `VRM モデルのマテリアルが ${match[1]} 個。モバイルのライブ合成を安定させるため、マテリアル数を減らしてください。`,
        "VRM モデルのマテリアルが多すぎます"
      );
    case "vrm-texture-budget":
      return templated(
        message,
        /^VRM model has (\d+) textures and (\d+) images; reduce texture count before release validation\.$/,
        (match) => `VRM モデルにテクスチャ ${match[1]} 個、画像 ${match[2]} 個があります。リリース検証の前にテクスチャ数を減らしてください。`,
        "VRM モデルのテクスチャが多すぎます"
      );
    default:
      return null;
  }
};

const faceTrackingText = (text: string): string => {
  const exact: Record<string, string> = {
    "Face tracking is disabled.": "フェイストラッキングは無効です。",
    "Face tracking is ready.": "フェイストラッキングの準備ができています。",
    "Face tracking is using simulated input.": "フェイストラッキングは疑似入力を使っています。",
    "Native face tracking is enabled, but the latest face state is lost.":
      "ネイティブのフェイストラッキングは有効ですが、最新の顔の状態を見失っています。",
    "Native face tracking has not reported runtime status yet.":
      "ネイティブのフェイストラッキングから、まだ稼働状態の報告がありません。",
    "A visible avatar source is in the scene, but face tracking is disabled.":
      "シーンに表示中のアバターがありますが、フェイストラッキングが無効です。",
    "Enable face tracking when validating VTuber avatar motion for production streams.":
      "本番配信向けに VTuber アバターの動きを検証するときは、フェイストラッキングを有効にしてください。",
    "Keep this tracker state with the next private iOS/Android validation run.":
      "この追跡状態を、次回の iOS/Android 非公開検証の記録とあわせて保管してください。",
    "Run Auto rig on the PNGTuber source, then manually tune the face, eye, mouth, and shoulder lines before physical validation.":
      "PNGTuber ソースで自動リグを実行し、実機検証の前に顔・目・口・肩のラインを手動で調整してください。",
    "Switch to native camera input and verify tracking on a physical mobile device before release validation.":
      "リリース検証の前に、ネイティブのカメラ入力へ切り替え、実機で追跡を確認してください。",
    "Reposition the camera/lighting and confirm tracking stays stable before starting a production stream.":
      "本番配信を始める前に、カメラの位置と照明を見直し、追跡が安定していることを確認してください。",
    "Open this scene on iOS/Android and confirm the tracker reads tracking before production validation.":
      "本番検証の前に、このシーンを iOS/Android で開き、追跡が読み取れていることを確認してください。",
    "Tune hair, eye, mouth, shoulder, face range, semantic face/body segment coverage, explicit eye/mouth deformation bands, and slice count until parts, pseudo-depth continuity, semantic segments, and eye/mouth segments reach production-ready scores.":
      "髪・目・口・肩・顔の範囲・顔と体の意味分割・目と口の変形帯・スライス数を調整し、各スコアが本番水準に達するまで見直してください。",
    "Face tracking is enabled, but no visible avatar source is in the scene.":
      "フェイストラッキングは有効ですが、シーンに表示中のアバターソースがありません。",
    "Add or enable a PNGTuber source above the screen capture layer before production validation.":
      "本番検証の前に、画面キャプチャより上のレイヤーに PNGTuber ソースを追加するか、有効にしてください。",
    "Face tracking is targeting Live2D and needs release-trusted native Cubism renderer proof.":
      "フェイストラッキングの対象は Live2D です。リリース用に信頼できるネイティブ Cubism レンダラーの証跡が必要です。",
    "Face tracking is targeting VRM/VRoid, but native VRM renderer proof is not ready yet.":
      "フェイストラッキングの対象は VRM/VRoid ですが、ネイティブ VRM レンダラーの証跡がまだ整っていません。",
    "Run a private physical-device validation with the release-trusted Cubism SDK, a loaded model, rendered pixels, and applied pose data.":
      "リリース用に信頼できる Cubism SDK で、モデルの読み込み・描画されたピクセル・適用されたポーズを含む非公開の実機検証を実行してください。",
    "Run a physical iOS/Android validation with the VRM renderer loaded, model rendered, and pose payload applied.":
      "VRM レンダラーの読み込み・モデルの描画・ポーズの適用を含めて、iOS/Android の実機検証を実行してください。",
    "Face tracking is enabled, but visible PNGTuber sources do not have prepared still-image assets.":
      "フェイストラッキングは有効ですが、表示中の PNGTuber ソースに準備済みの静止画素材がありません。",
    "Pick and prepare a PNGTuber still image so native iOS/Android compositors can render avatar motion.":
      "iOS/Android のネイティブ合成でアバターの動きを描画できるよう、PNGTuber の静止画を選んで準備してください。",
    "Confirm the camera tracker is still publishing fresh frames before starting a production stream.":
      "本番配信を始める前に、カメラの追跡が新しいフレームを送り続けていることを確認してください。",
    "Improve camera framing/lighting and repeat validation until native face landmark confidence is ready.":
      "ネイティブの顔の特徴点の信頼度が十分になるまで、カメラの構図と照明を見直して検証を繰り返してください。",
    "Native face tracking is reading, but no visible avatar source has applied motion yet.":
      "ネイティブのフェイストラッキングは読み取り中ですが、表示中のアバターソースにまだ動きが反映されていません。",
    "Confirm the prepared PNGTuber moves with head, blink, and mouth input during physical validation.":
      "実機検証で、準備済みの PNGTuber が頭・まばたき・口の入力に合わせて動くことを確認してください。"
  };
  const hit = lookup(exact, text);
  if (hit) {
    return hit;
  }

  const ready = execUpstream(/^Face tracking is ready with (\d+) (prepared PNGTuber|native-rendered VRM\/VRoid|native-rendered Live2D) sources?\.$/, text);
  if (ready) {
    const kind =
      ready[2] === "prepared PNGTuber"
        ? "準備済みの PNGTuber"
        : ready[2] === "native-rendered VRM/VRoid"
          ? "ネイティブ描画の VRM/VRoid"
          : "ネイティブ描画の Live2D";
    return `フェイストラッキングの準備ができています。${kind} ソース ${ready[1]} 件に対応しています。`;
  }
  const review = /^Still-image avatar rig needs review: (.*)$/s.exec(text);
  if (review) {
    return `静止画アバターのリグに確認が必要です: ${review[1]}`;
  }
  const score = execUpstream(/^Still-image avatar rig high-fidelity score is (\d+(?:\.\d+)?)\/100 (\S+)\.$/, text);
  if (score) {
    return `静止画アバターのリグの高精細スコアは ${score[1]}/100(評価 ${score[2]})です。`;
  }
  const stale = execUpstream(/^Native face tracking runtime is stale by (\d+(?:\.\d+)?) ms\.$/, text);
  if (stale) {
    return `ネイティブのフェイストラッキングの稼働状態が ${stale[1]} ms 古くなっています。`;
  }
  const confidence = execUpstream(/^Native face tracking is reading, but landmark confidence is (\d+(?:\.\d+)?)%\.$/, text);
  if (confidence) {
    return `ネイティブのフェイストラッキングは読み取り中ですが、顔の特徴点の信頼度は ${confidence[1]}% です。`;
  }
  return text;
};

const readinessMessageByCode = (code: string, message: string): string | null => {
  const fixed = lookup(fixedReadinessMessages, code);
  if (fixed !== undefined && code !== "face-tracking-not-production-ready") {
    return verifiedByCode(fixedReadinessMessages, fixedReadinessEnglish, code, message) ?? null;
  }

  // readiness.ts の英文テンプレート全体(`^...$`)に一致したときだけ訳し、それ以外は見出しに原文を添える。
  switch (code) {
    case "protocol-mismatch":
      return templated(
        message,
        /^Protocol selector is (\S+), but the URL is (\S+?)\.$/,
        (match) => `プロトコルの設定は ${match[1]} ですが、URL は ${match[2]} です。`,
        "プロトコルの設定と URL のプロトコルが一致していません"
      );
    case "face-tracking-not-production-ready": {
      // 上流は faceTrackingDiagnostics の summary をそのまま渡す。原因ごとに訳し、未知の原因は原文を残す。
      const localized = faceTrackingText(message);
      return localized !== message ? localized : withDetail("フェイストラッキングは本番配信の準備ができていません", message);
    }
    case "quality-video-bitrate":
      return templated(
        message,
        /^Video bitrate must stay between (\d+(?:\.\d+)?) and (\d+(?:\.\d+)?) kbps\.$/,
        (match) => `映像ビットレートは ${match[1]} kbps 以上 ${match[2]} kbps 以下にしてください。`,
        "映像ビットレートを許容範囲内にしてください"
      );
    case "quality-audio-bitrate":
      return templated(
        message,
        /^Audio bitrate must stay between (\d+(?:\.\d+)?) and (\d+(?:\.\d+)?) kbps\.$/,
        (match) => `音声ビットレートは ${match[1]} kbps 以上 ${match[2]} kbps 以下にしてください。`,
        "音声ビットレートを許容範囲内にしてください"
      );
    case "quality-high-frame-rate-bitrate":
      return templated(
        message,
        /^50\/60 fps streams usually need at least (\d+(?:\.\d+)?) kbps\.$/,
        (match) => `50/60 fps の配信には、通常 ${match[1]} kbps 以上が必要です。`,
        "高フレームレートの配信ビットレートを確認してください"
      );
    case "scene-complexity-total-source-count":
      return templated(
        message,
        /^(\d+) scene sources are configured\. Keep mobile production scenes at (\d+) sources or fewer unless physical validation proves the target devices remain stable\.$/,
        (match) =>
          `シーンに ${match[1]} 件のソースがあります。対象端末での安定性を実機で確認していない場合、モバイル本番のシーンは ${match[2]} 件以内にしてください。`,
        "シーンのソースが多すぎます"
      );
    case "scene-complexity-visible-source-count":
      return templated(
        message,
        /^(\d+) visible sources are enabled\. Reduce visible layers before public launch or retain physical-device evidence for this exact scene complexity\.$/,
        (match) =>
          `表示中のソースが ${match[1]} 件あります。公開前に表示レイヤーを減らすか、このシーン構成の実機検証の記録を残してください。`,
        "表示中のソースが多すぎます"
      );
    case "scene-complexity-visible-overlay-count":
      return templated(
        message,
        /^(\d+) visible overlay sources are stacked above or around screen capture\. Mobile native compositors should stay at (\d+) overlays or fewer for release-critical streams unless retained physical-device evidence proves this exact composition is stable\.$/,
        (match) =>
          `画面キャプチャの上や周囲に、表示中のオーバーレイが ${match[1]} 件重なっています。リリース重視の配信では、この構成の実機検証の記録がない限り ${match[2]} 件以内にしてください。`,
        "表示中のオーバーレイが多すぎます"
      );
    case "scene-complexity-text-overlay-count":
      return templated(
        message,
        /^(\d+) visible text overlays are enabled\. Consolidate titles, subtitles, badges, and tickers before public launch to reduce layout and thermal risk\.$/,
        (match) =>
          `表示中のテキストオーバーレイが ${match[1]} 件あります。レイアウトと発熱の負担を減らすため、公開前にタイトル・字幕・バッジ・ティッカーをまとめてください。`,
        "表示中のテキストオーバーレイが多すぎます"
      );
    case "scene-complexity-chat-overlay-count":
      return templated(
        message,
        /^(\d+) visible chat overlays are enabled\. Use one primary chat source for public streams unless the duplicate overlays are physically validated\.$/,
        (match) =>
          `表示中のコメントオーバーレイが ${match[1]} 件あります。実機で検証済みでない限り、公開配信ではコメント表示を 1 つにしてください。`,
        "表示中のコメントオーバーレイが複数あります"
      );
    case "scene-layered-rig-source-limit":
      return templated(
        message,
        /^(\d+) visible layered-rig sources are enabled\. Native output renders only one layered-rig source at a time\.$/,
        (match) => `表示中のレイヤードリグが ${match[1]} 件あります。ネイティブ出力で描画されるのは 1 度に 1 件だけです。`,
        "表示中のレイヤードリグが複数あります"
      );
    case "scene-chat-overlay-background-opaque":
      return withNames(
        message,
        " uses a non-transparent chat background that can cover gameplay or avatar overlays.",
        " のコメント背景が透過ではありません。ゲーム画面やアバターを隠す可能性があります。",
        "コメント背景が透過ではありません"
      );
    case "scene-chat-overlay-url-redaction-disabled":
      return withNames(
        message,
        " can display raw comment URLs on the stream overlay.",
        " は、コメントの URL をそのまま配信画面に表示する可能性があります。",
        "コメントの URL をそのまま配信画面に表示する可能性があります"
      );
    case "scene-chat-overlay-layout-risk":
      return withNames(
        message,
        " may clip comments or render unreadably on mobile output.",
        " は、モバイル出力でコメントが切れたり読めなくなったりする可能性があります。",
        "モバイル出力でコメントが切れたり読めなくなったりする可能性があります"
      );
    case "scene-chat-overlay-safe-area-risk":
    case "scene-text-overlay-safe-area-risk":
      return withNames(
        message,
        " is too close to the program edge for phone and platform overlay safe areas.",
        " は画面端に近く、スマートフォンや配信先のオーバーレイのセーフエリアに収まりません。",
        "オーバーレイが画面端に近く、セーフエリアに収まりません"
      );
    case "scene-chat-overlay-avatar-overlap-risk":
    case "scene-text-overlay-avatar-overlap-risk":
      return withNames(
        message,
        " overlaps a visible avatar layer and may cover the model during gameplay.",
        " が表示中のアバターに重なっており、配信中にモデルを隠す可能性があります。",
        "オーバーレイが表示中のアバターに重なっています"
      );
    case "scene-text-overlay-background-dominant":
      return withNames(
        message,
        " uses a large opaque text backdrop that can hide gameplay, avatar motion, or platform safety UI.",
        " の文字背景が大きく不透明で、ゲーム画面・アバターの動き・配信先の安全 UI を隠す可能性があります。",
        "文字背景が大きく不透明です"
      );
    case "scene-text-overlay-layout-risk":
      return withNames(
        message,
        " may clip or render unreadable text on mobile output.",
        " は、モバイル出力で文字が切れたり読めなくなったりする可能性があります。",
        "モバイル出力で文字が切れたり読めなくなったりする可能性があります"
      );
    case "scene-text-overlay-sensitive-content":
      return withNames(
        message,
        " appears to contain a stream key, OAuth token, API credential, contact detail, or invite link.",
        " に、ストリームキー・OAuth トークン・API 認証情報・連絡先・招待リンクが含まれているようです。",
        "テキストオーバーレイに機密情報が含まれているようです"
      );
    default:
      break;
  }

  if (code.startsWith("scene-native-composition-")) {
    const localized = localizeNativeCompositionSummary(message);
    if (localized) {
      return localized;
    }
    // 上流の summary に一致しない場合は、状態の見出しに原文を添えて詳細を残す。
    const coverage = code.slice("scene-native-composition-".length);
    const byCoverage: Record<string, string> = {
      empty: "ネイティブ配信に使える表示ソースがありません",
      "no-screen-capture": "表示中の画面キャプチャがありません",
      "preview-only-overlays": "一部のソースが、現在のネイティブ合成の順序や対応範囲に含まれていません",
      "native-overlays": "ネイティブ対応のオーバーレイの素材準備が必要です",
      "screen-only": "ネイティブ配信は画面のみです"
    };
    const head = lookup(byCoverage, coverage);
    return head ? withDetail(head, message) : null;
  }

  if (code.startsWith("scene-live2d-")) {
    return localizeLive2dModelIssue(code.slice("scene-".length), message);
  }
  if (code.startsWith("scene-vrm-")) {
    return localizeVrmModelIssue(code.slice("scene-".length), message);
  }

  return null;
};

export const localizeFaceTrackingText = (text: string): string => redactDisplayText(faceTrackingText(text));

export const localizeReadinessIssueMessage = (issue: ReadinessIssue): string =>
  redactDisplayText(readinessMessageByCode(issue.code, issue.message) ?? issue.message);

// ---------------------------------------------------------------------------
// Start preflight
// ---------------------------------------------------------------------------

const preflightLabelJa: Record<string, string> = {
  Endpoint: "配信先",
  "Stream key": "ストリームキー",
  Quality: "画質",
  Scene: "シーン",
  Security: "セキュリティ",
  Mic: "マイク",
  "Face tracking": "フェイストラッキング",
  "Device encoder": "端末エンコーダー",
  "Avatar tracking": "アバター追跡",
  "Live captions": "ライブ字幕",
  Engine: "エンジン",
  "Native engine": "ネイティブエンジン",
  "Android publisher": "Android 配信方式",
  Operation: "操作",
  "Last operation": "直前の操作",
  "Commercial validation": "商用検証",
  "Encrypted validation evidence": "暗号化済み検証証跡",
  "YouTube OAuth": "YouTube 認証",
  "YouTube broadcast": "YouTube 配信枠",
  "YouTube stream": "YouTube ストリーム",
  "YouTube privacy": "YouTube 公開設定",
  "YouTube stream binding": "YouTube ストリーム紐付け",
  "YouTube status": "YouTube 状態",
  "Twitch OAuth": "Twitch 認証",
  "Twitch status": "Twitch 状態",
  "Twitch title": "Twitch タイトル",
  "Twitch category": "Twitch カテゴリ",
  "Twitch language": "Twitch 言語",
  "Monitor route": "モニター経路",
  "Broadcast mixer": "配信ミキサー",
  "Auto duck": "自動ダッキング",
  "Chat readout": "コメント読み上げ",
  "Chat safety": "コメント安全設定",
  "Platform chat": "配信先チャット",
  "Platform chat OAuth": "配信先チャット認証",
  Destination: "配信先",
  Broadcast: "配信枠",
  Stream: "ストリーム",
  Status: "状態",
  Health: "ヘルス",
  Validation: "検証",
  Encoder: "エンコーダー",
  Ingest: "取り込み",
  "Public checklist": "公開前チェック"
};

export const localizePreflightLabel = (label: string): string => redactDisplayText(lookup(preflightLabelJa, label) ?? label);

const preflightRecommendationJa: Record<string, string> = {
  "Set a valid YouTube Live, Twitch, or custom RTMP(S) ingest endpoint.":
    "YouTube Live、Twitch、またはカスタム RTMP(S) の有効な取り込み先を設定してください。",
  "Paste the full stream key from the destination platform before starting.":
    "配信開始前に、配信先のストリームキーを最後まで貼り付けてください。",
  "Pick a supported resolution, FPS, and bitrate profile for the target platform.":
    "配信先が対応している解像度・FPS・ビットレートの組み合わせを選んでください。",
  "Enable at least one visible scene source and confirm the program preview.":
    "表示するソースを 1 つ以上有効にして、プログラム画面を確認してください。",
  "Prefer RTMPS for production streams when the platform supports it.":
    "本番配信では、配信先が対応していれば RTMPS を使ってください。",
  "Lower risky monitor or gain settings before going live.":
    "配信前に、危険なモニター設定やゲイン設定を下げてください。",
  "Confirm a prepared PNGTuber source and stable native camera tracking before production validation.":
    "本番検証の前に、準備済みの PNGTuber ソースとネイティブカメラの安定した追跡を確認してください。",
  "Retain passing iOS Metal and Android OpenGL ES validation runs with release-trusted Cubism model, render, pixel, and pose proof. Use a prepared PNGTuber source for public streams while collecting that proof.":
    "iOS Metal と Android OpenGL ES で、リリース用に信頼できる Cubism のモデル・描画・ピクセル・ポーズの証跡つきの検証結果を残してください。証跡の収集中は、公開配信に準備済みの PNGTuber ソースを使ってください。",
  "Import a local Cubism model3.json package before validating Live2D for native production output.":
    "Live2D をネイティブ本番出力で検証する前に、ローカルの Cubism model3.json パッケージを取り込んでください。",
  "Use a prepared PNGTuber source for platform-visible production streams until native VRM rendering is integrated and validated.":
    "ネイティブ VRM 描画の統合と検証が終わるまで、配信先に公開する本番配信では準備済みの PNGTuber ソースを使ってください。",
  "Import a local VRM or GLB package before validating VRoid/VRM for native production output.":
    "VRoid/VRM をネイティブ本番出力で検証する前に、ローカルの VRM または GLB パッケージを取り込んでください。",
  "Prepare PNGTuber and image assets with the mobile asset picker so iOS ReplayKit can load App Group file URLs before public or Twitch launch.":
    "公開配信や Twitch 配信の前に、モバイルの素材ピッカーで PNGTuber と画像素材を準備し、iOS ReplayKit が App Group のファイル URL を読み込めるようにしてください。",
  "Keep release-critical output to supported overlays above the screen source, and remove preview-only underlays or unsupported sources before public or Twitch launch.":
    "公開配信や Twitch 配信の前に、対応しているオーバーレイを画面ソースの上に置き、プレビュー専用の下敷きや未対応のソースを外してください。",
  "Enable a screen source and confirm the native compositor output before public or Twitch launch.":
    "公開配信や Twitch 配信の前に、画面ソースを有効にして、ネイティブ合成の出力を確認してください。",
  "Keep chat overlay background opacity at 0 for transparent comment overlays unless an intentional lower-third design has been validated on device.":
    "ローワーサードなど意図したデザインを実機で検証済みでない限り、コメント背景の不透明度は 0 にして透過のままにしてください。",
  "Turn chat overlay URL redaction on before public streams so viewer-posted links are not displayed raw on the broadcast.":
    "公開配信の前にコメントオーバーレイの URL 伏せ字をオンにして、視聴者が投稿したリンクをそのまま映さないようにしてください。",
  "Reduce the text backdrop opacity or size, or keep the text as a validated lower-third so gameplay and avatar motion remain visible on device.":
    "文字背景の不透明度やサイズを下げるか、検証済みのローワーサードとして使い、ゲーム画面とアバターの動きが実機で見えるようにしてください。",
  "Remove stream keys, OAuth tokens, callback URLs, and API credentials from visible text or subtitle overlays before starting.":
    "配信開始前に、表示中のテキストや字幕から、ストリームキー・OAuth トークン・コールバック URL・API 認証情報を取り除いてください。",
  "Select a lower resolution, frame rate, or bitrate, then run the device encoder check again.":
    "解像度・フレームレート・ビットレートのいずれかを下げてから、端末エンコーダーの確認をもう一度実行してください。",
  "Use a hardware encoder or lower the quality target before a public broadcast.":
    "公開配信の前に、ハードウェアエンコーダーを使うか、画質の目標を下げてください。",
  "Run the device encoder check again before a public broadcast.":
    "公開配信の前に、端末エンコーダーの確認をもう一度実行してください。",
  "Retry only after checking the last error in diagnostics.": "診断で直前のエラーを確認してから、再試行してください。",
  "Wait for the current stream operation to finish before starting again.":
    "現在の配信操作が終わるまで待ってから、もう一度開始してください。",
  "Run the iOS or Android app with the native LiveCaster module linked before starting YouTube Public or Twitch streams.":
    "YouTube 公開配信や Twitch 配信を始める前に、ネイティブの LiveCaster モジュールをリンクした iOS または Android アプリで実行してください。",
  "Switch Android publisher mode to direct MediaCodec and retain passing Android physical validation evidence before going public.":
    "公開前に、Android の配信方式を MediaCodec 直接配信へ切り替え、Android 実機での合格した検証の記録を残してください。",
  "Wait for the active operation to complete before starting a new stream.":
    "実行中の操作が終わるまで待ってから、新しい配信を始めてください。",
  "Retry Stop until native shutdown is confirmed before starting another stream.":
    "次の配信を始める前に、ネイティブ側の停止が確認できるまで停止を再試行してください。",
  "Review the failure message and retry when the setup looks correct.":
    "失敗の内容を確認し、設定に問題がなければ再試行してください。",
  "Complete commercial validation before starting public or platform-visible streams.":
    "公開配信や配信先に公開される配信を始める前に、商用検証を完了してください。",
  "Keep this as a controlled validation stream; switch to public only after commercial validation is ready.":
    "管理された検証配信として扱い、商用検証が整ってから公開に切り替えてください。",
  "Use a private endpoint or staging ingest until commercial validation is ready.":
    "商用検証が整うまで、非公開のエンドポイントまたはステージング用の取り込み先を使ってください。",
  "Wait for encrypted evidence storage and read-back verification before starting a platform-visible stream.":
    "配信先に公開される配信を始める前に、暗号化証跡の保存と読み戻しの確認が終わるまで待ってください。",
  "Reload encrypted evidence storage and complete read-back verification before starting a platform-visible stream.":
    "配信先に公開される配信を始める前に、暗号化証跡ストレージを再読み込みし、読み戻しの確認を完了してください。",
  "Retry secure evidence storage before relying on diagnostics or exporting release evidence.":
    "診断に頼ったりリリースの証跡を書き出したりする前に、安全な証跡ストレージを再試行してください。",
  "Wait for secure evidence storage to finish loading before release validation.":
    "リリース検証の前に、安全な証跡ストレージの読み込みが終わるまで待ってください。",
  "Keep the app open until every pending evidence item is durably verified.":
    "保留中の証跡がすべて確実に保存・確認されるまで、アプリを開いたままにしてください。",
  "Create and bind a YouTube broadcast before starting a platform-visible stream.":
    "配信先に公開される配信を始める前に、YouTube の配信枠を作成して紐付けてください。",
  "Create or sync a reusable YouTube stream key, then bind it to a broadcast.":
    "再利用できる YouTube のストリームキーを作成または同期し、配信枠に紐付けてください。",
  "Create a new YouTube broadcast before starting another platform-visible stream.":
    "次の配信を始める前に、新しい YouTube の配信枠を作成してください。",
  "Refresh YouTube status and confirm the previous broadcast is not still active before starting the local encoder.":
    "ローカルのエンコーダーを開始する前に、YouTube の状態を更新し、前の配信枠が終了していることを確認してください。",
  "Refresh or recreate the YouTube broadcast so the dashboard privacy matches the app setting before starting.":
    "開始前に、YouTube の配信枠を更新または作り直し、ダッシュボードの公開設定をアプリの設定に合わせてください。",
  "Recreate or rebind the YouTube broadcast after syncing the stream key so the broadcast uses the same stream ID before starting.":
    "開始前に、ストリームキーを同期してから配信枠を作り直すか紐付け直し、同じストリーム ID を使うようにしてください。",
  "Refresh Twitch status or stop the existing live stream before starting another encoder session.":
    "別のエンコーダーセッションを始める前に、Twitch の状態を更新するか、既存のライブ配信を停止してください。",
  "Apply Twitch metadata or update the app title so both match before starting.":
    "開始前に、Twitch のメタデータを反映するか、アプリのタイトルを更新して両者を一致させてください。",
  "Apply Twitch metadata or refresh the dashboard status after changing the category.":
    "カテゴリを変更したら、Twitch のメタデータを反映するか、ダッシュボードの状態を更新してください。",
  "Apply Twitch metadata or update the app language so both match before starting.":
    "開始前に、Twitch のメタデータを反映するか、アプリの言語を更新して両者を一致させてください。",
  "Unmute at least one broadcast audio channel before starting.":
    "開始前に、配信音声のチャンネルを 1 つ以上ミュート解除してください。",
  "Unmute the mic channel if the stream should include your voice.":
    "配信に自分の声を入れる場合は、マイクのチャンネルをミュート解除してください。",
  "Unmute the broadcast mic channel or turn Auto duck off.":
    "配信のマイクチャンネルをミュート解除するか、自動ダッキングをオフにしてください。",
  "Switch Android publisher mode to direct MediaCodec before relying on Auto duck.":
    "自動ダッキングを使う前に、Android の配信方式を MediaCodec 直接配信へ切り替えてください。",
  "Turn on chat readout before production streams if comments should be spoken aloud.":
    "コメントを読み上げる場合は、本番配信の前にコメント読み上げをオンにしてください。",
  "Turn URL redaction on before public streams so spoken comments do not read unsafe or private links aloud.":
    "公開配信の前に URL の伏せ字をオンにして、危険なリンクや非公開のリンクを読み上げないようにしてください。",
  "Turn command skipping on before public streams so bot commands and giveaway entries are not spoken aloud.":
    "公開配信の前にコマンドのスキップをオンにして、ボットのコマンドやプレゼント企画の応募を読み上げないようにしてください。",
  "Turn moderation filtering on before public streams so spam bursts are kept out of readout and overlays.":
    "公開配信の前にモデレーションのフィルターをオンにして、連投スパムを読み上げやオーバーレイに出さないようにしてください。",
  "Turn excessive-caps filtering on before public streams so shouty spam is not spoken aloud or shown on the overlay.":
    "公開配信の前に大文字連発のフィルターをオンにして、叫ぶようなスパムを読み上げやオーバーレイに出さないようにしてください。",
  "Use a per-viewer limit of 12 messages per minute or lower before public streams.":
    "公開配信の前に、視聴者ごとの上限を 1 分あたり 12 件以下にしてください。",
  "Connect the platform OAuth session before starting a stream with chat readout enabled.":
    "コメント読み上げをオンにして配信を始める前に、配信先の OAuth セッションを接続してください。",
  "Set the YouTube live chat ID or Twitch channel before starting a stream with chat readout enabled.":
    "コメント読み上げをオンにして配信を始める前に、YouTube のライブチャット ID か Twitch のチャンネルを設定してください。",
  "Wait for chat connection to finish before production validation.":
    "本番検証の前に、チャット接続が完了するまで待ってください。",
  "Connect and test platform chat before production validation so comments can be read aloud.":
    "コメントを読み上げられるように、本番検証の前に配信先チャットを接続してテストしてください。",
  "Resolve launch blocks before going live.": "配信を始める前に、開始を妨げている項目を解消してください。",
  "Review warnings, then start when ready.": "警告を確認し、準備ができたら配信を開始してください。",
  "Start the stream when you are ready.": "準備ができたら配信を開始してください。"
};

const localizePreflightRecommendationText = (text: string): string => {
  const exact = lookup(preflightRecommendationJa, text);
  if (exact) {
    return exact;
  }
  const refresh = /^Refresh (\S+) status before starting a production stream\.$/.exec(text);
  if (refresh) {
    return `本番配信を始める前に、${platformName(refresh[1] ?? "")} の状態を更新してください。`;
  }
  const refreshWithin = execUpstream(/^Refresh (\S+) status within (\d+) minutes of starting a production stream\.$/, text);
  if (refreshWithin) {
    return `本番配信を始める前の ${refreshWithin[2]} 分以内に、${platformName(refreshWithin[1] ?? "")} の状態を更新してください。`;
  }
  const oauthReconnect = /^Reconnect (\S+) OAuth before using (.+)\.$/.exec(text);
  if (oauthReconnect) {
    return `${localizePurposeLabel(oauthReconnect[2] ?? "")}を使う前に、${platformName(oauthReconnect[1] ?? "")} の OAuth を再接続してください。`;
  }
  const oauthRefresh = /^Refresh (\S+) OAuth before using (.+)\.$/.exec(text);
  if (oauthRefresh) {
    return `${localizePurposeLabel(oauthRefresh[2] ?? "")}を使う前に、${platformName(oauthRefresh[1] ?? "")} の OAuth を更新してください。`;
  }
  const oauthScopes = /^Reconnect (\S+) OAuth so required scopes are retained: (.+)\.$/.exec(text);
  if (oauthScopes) {
    return `必要なスコープを保持するため、${platformName(oauthScopes[1] ?? "")} の OAuth を再接続してください。対象スコープ: ${listJoin(oauthScopes[2] ?? "")}`;
  }
  const oauthMissing = /^Reconnect (\S+) OAuth with the required scopes? before using (.+)\.$/.exec(text);
  if (oauthMissing) {
    return `${localizePurposeLabel(oauthMissing[2] ?? "")}を使う前に、必要なスコープを付けて ${platformName(oauthMissing[1] ?? "")} の OAuth を再接続してください。`;
  }
  return text;
};

const localizePurposeLabel = (label: string): string => {
  const known: Record<string, string> = {
    "YouTube chat readout": "YouTube のコメント読み上げ",
    "Twitch chat readout": "Twitch のコメント読み上げ",
    "Twitch channel management": "Twitch のチャンネル管理",
    "YouTube broadcast management": "YouTube の配信枠管理",
    "YouTube OAuth": "YouTube の認証",
    "Twitch OAuth": "Twitch の認証"
  };
  return lookup(known, label) ?? label;
};

const localizeOAuthHealthMessage = (message: string): string | null => {
  let match = /^(.+) OAuth credential is not stored\.$/.exec(message);
  if (match) {
    return `${localizePurposeLabel(match[1] ?? "")}の OAuth 認証情報が保存されていません。`;
  }
  match = /^(.+) requires (\S+) OAuth, but the stored credential is for (\S+)\.$/.exec(message);
  if (match) {
    return `${localizePurposeLabel(match[1] ?? "")}には ${platformName(match[2] ?? "")} の OAuth が必要ですが、保存されている認証情報は ${platformName(match[3] ?? "")} 用です。`;
  }
  match = /^(.+) OAuth scope evidence is not retained\.$/.exec(message);
  if (match) {
    return `${localizePurposeLabel(match[1] ?? "")}の OAuth スコープの記録が残っていません。`;
  }
  match = /^(.+) OAuth credential is missing required scopes?: (.+)\.$/.exec(message);
  if (match) {
    return `${localizePurposeLabel(match[1] ?? "")}の OAuth 認証情報に、必要なスコープが不足しています: ${listJoin(match[2] ?? "")}`;
  }
  match = /^(.+) OAuth credential has expired( and needs refresh)?\.$/.exec(message);
  if (match) {
    return `${localizePurposeLabel(match[1] ?? "")}の OAuth 認証情報の有効期限が切れています。${match[2] ? "更新が必要です。" : ""}`;
  }
  match = /^(.+) OAuth credential expires soon( and should be refreshed)?\.$/.exec(message);
  if (match) {
    return `${localizePurposeLabel(match[1] ?? "")}の OAuth 認証情報の期限がまもなく切れます。${match[2] ? "更新してください。" : ""}`;
  }
  return null;
};

const engineStatusJa: Record<string, string> = {
  idle: "待機中",
  preparing: "準備中",
  live: "配信中",
  reconnecting: "再接続中",
  stopping: "停止処理中",
  failed: "失敗"
};

/**
 * ドメイン層は未設定のカテゴリを `unknown` / `unknown (ID)` と表記する。
 * カテゴリ名はユーザー・配信先が決める固有名詞なので、その形式に完全一致する場合だけ「不明」へ置き換え、
 * `unknown-world` のような名前の一部には一切触れない。
 */
const localizeCategoryLabel = (value: string): string => {
  if (value === "unknown") {
    return "不明";
  }
  const withId = execUpstream(/^unknown( \(\d+\))$/, value);
  return withId ? `不明${withId[1]}` : value;
};

/** streamStartPreflight.ts が各コードで出す英文(完全一致の確認用)。 */
const preflightFixedEnglish: Record<string, string> = {
  "avatar-face-tracking-disabled": "A visible avatar source is in the scene, but face tracking is disabled.",
  "engine-previous-failure": "Previous stream attempt ended in a failed state.",
  "engine-preparing": "Stream encoder is still preparing.",
  "engine-live": "A stream is already live.",
  "engine-reconnecting": "Stream recovery is reconnecting.",
  "engine-stopping": "Stream shutdown is still in progress.",
  "validation-youtube-public-not-ready": "YouTube Live is set to public, but commercial validation is not ready.",
  "validation-twitch-public-not-ready": "Twitch streams are platform-visible, but commercial validation is not ready.",
  "validation-youtube-unlisted-not-ready": "YouTube Live is unlisted, but commercial validation is not ready.",
  "validation-custom-not-ready": "Custom ingest visibility is unknown, and commercial validation is not ready.",
  "publishing-youtube-broadcast-required": "YouTube Live is platform-visible, but no bound broadcast is selected.",
  "publishing-youtube-stream-required": "YouTube Live is platform-visible, but no YouTube stream ID is saved.",
  "publishing-youtube-broadcast-complete": "The selected YouTube broadcast is already complete.",
  "publishing-youtube-broadcast-already-live": "The selected YouTube broadcast is already live.",
  "publishing-twitch-already-live": "Twitch channel status is already live.",
  "audio-ducking-mic-silent": "Auto duck is enabled, but the broadcast mic channel is muted or set to zero.",
  "audio-ducking-backend-unsupported": "Android RootEncoder compatibility mode cannot sidechain the captured app-audio mix.",
  "chat-reader-disabled": "Platform chat is enabled, but chat readout is turned off.",
  "chat-reader-url-redaction-disabled": "Chat readout URL redaction is turned off.",
  "chat-reader-command-skip-disabled": "Chat command skipping is turned off.",
  "chat-reader-moderation-disabled": "Chat moderation filtering is turned off.",
  "chat-reader-caps-filter-disabled": "Excessive-caps chat filtering is turned off.",
  "chat-platform-not-connected": "Platform chat is configured but not connected."
};

/**
 * streamStartPreflight.ts / streamDiagnostics.ts の配信ミキサー文: `${固定文} ${summary}`。
 * 固定文で始まるときだけ訳し、続く summary は原文のまま残す。始まらない場合は見出しに原文を添える。
 */
const localizeBroadcastMixerMessage = (code: string, message: string): string | null => {
  const variants: Record<string, { marker: string; ja: string }> = {
    "broadcast-mixer-silent": {
      marker: "All broadcast audio channels are muted or set to zero.",
      ja: "配信音声のチャンネルがすべてミュート、または 0 になっています。"
    },
    "broadcast-mixer-mic-muted": {
      marker: "The mic channel is muted or set to zero in the broadcast mix.",
      ja: "配信ミックスで、マイクのチャンネルがミュートまたは 0 になっています。"
    }
  };
  const variant = lookup(variants, code);
  if (!variant) {
    return null;
  }
  if (message === variant.marker) {
    return variant.ja;
  }
  if (message.startsWith(`${variant.marker} `)) {
    return `${variant.ja}${message.slice(variant.marker.length + 1)}`;
  }
  return withDetail(variant.ja, message);
};

const localizePreflightMessage = (issue: Pick<StreamStartPreflightIssue, "code" | "message">): string => {
  const { code, message } = issue;

  if (code.startsWith("readiness-")) {
    const base = code.slice("readiness-".length);
    return readinessMessageByCode(base, message) ?? message;
  }

  const fixed: Record<string, string> = {
    "avatar-face-tracking-disabled": "シーンに表示中のアバターがありますが、フェイストラッキングが無効です。",
    "engine-previous-failure": "前回の配信は失敗状態で終了しています。",
    "engine-preparing": "配信エンコーダーがまだ準備中です。",
    "engine-live": "すでに配信中です。",
    "engine-reconnecting": "配信を再接続しています。",
    "engine-stopping": "配信の停止処理がまだ続いています。",
    "validation-youtube-public-not-ready": "YouTube Live は公開に設定されていますが、商用検証が整っていません。",
    "validation-twitch-public-not-ready": "Twitch 配信は配信先に公開されますが、商用検証が整っていません。",
    "validation-youtube-unlisted-not-ready": "YouTube Live は限定公開ですが、商用検証が整っていません。",
    "validation-custom-not-ready": "カスタム取り込みの公開範囲が不明で、商用検証も整っていません。",
    "publishing-youtube-broadcast-required":
      "YouTube Live は配信先に公開されますが、紐付いた配信枠が選択されていません。",
    "publishing-youtube-stream-required":
      "YouTube Live は配信先に公開されますが、YouTube のストリーム ID が保存されていません。",
    "publishing-youtube-broadcast-complete": "選択中の YouTube の配信枠はすでに終了しています。",
    "publishing-youtube-broadcast-already-live": "選択中の YouTube の配信枠はすでにライブ中です。",
    "publishing-twitch-already-live": "Twitch のチャンネルはすでにライブ中です。",
    "audio-ducking-mic-silent": "自動ダッキングは有効ですが、配信のマイクチャンネルがミュートまたは 0 になっています。",
    "audio-ducking-backend-unsupported":
      "Android の RootEncoder 互換モードでは、取り込んだアプリ音声のミックスにサイドチェーンを適用できません。",
    "chat-reader-disabled": "配信先のチャットは有効ですが、コメント読み上げがオフです。",
    "chat-reader-url-redaction-disabled": "コメント読み上げの URL 伏せ字がオフです。",
    "chat-reader-command-skip-disabled": "コメントのコマンドスキップがオフです。",
    "chat-reader-moderation-disabled": "コメントのモデレーションフィルターがオフです。",
    "chat-reader-caps-filter-disabled": "大文字連発のコメントフィルターがオフです。",
    "chat-platform-not-connected": "配信先チャットは設定済みですが、接続されていません。"
  };
  const fixedMessage = verifiedByCode(fixed, preflightFixedEnglish, code, message);
  if (fixedMessage) {
    return fixedMessage;
  }

  if (code === "avatar-face-tracking-not-production-ready") {
    const localized = faceTrackingText(message);
    return localized !== message ? localized : withDetail("アバターのフェイストラッキングは本番配信の準備ができていません", message);
  }
  if (code === "engine-native-required") {
    return templated(
      message,
      /^Native streaming engine is required for platform-visible streams, but current engine platform is (.+)\.$/s,
      (match) => `配信先に公開される配信にはネイティブ配信エンジンが必要ですが、現在のエンジンは ${match[1]} です。`,
      "配信先に公開される配信にはネイティブ配信エンジンが必要です"
    );
  }
  if (code === "engine-android-publisher-mode-not-commercial") {
    return templated(
      message,
      /^Android platform-visible streams require the direct MediaCodec publisher, but the profile is set to (.+)\.$/s,
      (match) => `Android で配信先に公開する配信には MediaCodec 直接配信が必要ですが、プロファイルは ${match[1]} になっています。`,
      "Android で配信先に公開する配信には MediaCodec 直接配信が必要です"
    );
  }
  if (code === "publishing-youtube-privacy-mismatch") {
    const match = /^YouTube broadcast privacy is (.+), but the app is configured for (.+)\.$/.exec(message);
    return match
      ? `YouTube の配信枠の公開設定は ${match[1]} ですが、アプリの設定は ${match[2]} です。`
      : withDetail("YouTube の配信枠の公開設定が、アプリの設定と一致していません", message);
  }
  if (code === "publishing-youtube-bound-stream-mismatch") {
    const match = /^YouTube broadcast is bound to stream (.+), but the app stream key is for (.+)\.$/.exec(message);
    return match
      ? `YouTube の配信枠はストリーム ${match[1]} に紐付いていますが、アプリのストリームキーは ${match[2]} 用です。`
      : withDetail("YouTube の配信枠が紐付いているストリームと、アプリのストリームキーが一致していません", message);
  }
  if (code === "publishing-twitch-title-mismatch") {
    const match = /^Twitch dashboard title is "(.*)", but the app is configured for "(.*)"\.$/s.exec(message);
    return match
      ? `Twitch ダッシュボードのタイトルは「${match[1]}」ですが、アプリの設定は「${match[2]}」です。`
      : withDetail("Twitch ダッシュボードのタイトルが、アプリの設定と一致していません", message);
  }
  if (code === "publishing-twitch-category-mismatch") {
    const match = /^Twitch dashboard category is (.*), but the app is configured for (.*)\.$/s.exec(message);
    return match
      ? `Twitch ダッシュボードのカテゴリは ${localizeCategoryLabel(match[1] ?? "")} ですが、アプリの設定は ${localizeCategoryLabel(match[2] ?? "")} です。`
      : withDetail("Twitch ダッシュボードのカテゴリが、アプリの設定と一致していません", message);
  }
  if (code === "publishing-twitch-language-mismatch") {
    const match = /^Twitch dashboard language is (.+), but the app is configured for (.+)\.$/.exec(message);
    return match
      ? `Twitch ダッシュボードの言語は ${match[1]} ですが、アプリの設定は ${match[2]} です。`
      : withDetail("Twitch ダッシュボードの言語が、アプリの設定と一致していません", message);
  }

  const statusMatch = /^publishing-(youtube|twitch)-status-(unchecked|invalid|stale)$/.exec(code);
  if (statusMatch) {
    // streamStartPreflight.ts の英文と完全一致(stale はテンプレート全体一致)したときだけ訳す。
    const platform = statusMatch[1] === "youtube" ? "YouTube" : "Twitch";
    if (statusMatch[2] === "unchecked") {
      return exactOrDetail(
        message,
        `${platform} dashboard status has not been refreshed in this profile.`,
        `${platform} のダッシュボードの状態が、このプロファイルでまだ更新されていません。`
      );
    }
    if (statusMatch[2] === "invalid") {
      return exactOrDetail(message, `${platform} dashboard status timestamp is invalid.`, `${platform} のダッシュボードの状態の時刻が不正です。`);
    }
    return templated(
      message,
      new RegExp(`^${platform} dashboard status is (\\d+) minutes old\\.$`),
      (match) => `${platform} のダッシュボードの状態が ${match[1]} 分前のものです。`,
      `${platform} のダッシュボードの状態が古くなっています`
    );
  }

  const mixer = localizeBroadcastMixerMessage(code, message);
  if (mixer !== null) {
    return mixer;
  }

  if (code.startsWith("validation-evidence-persistence-")) {
    const sentence = localizeEvidencePersistenceMessage(message);
    if (sentence) {
      return sentence;
    }
    // 未知の文言(上流の summary を素通しした場合など)は、状態の見出しに原文を添えて詳細を残す。
    const head = lookup(evidencePersistenceConditionHeadJa, code.slice("validation-evidence-persistence-".length));
    return head ? withDetail(head, message) : message;
  }

  const chatAuth: Record<string, string> = {
    "YouTube access token is required.": "YouTube のアクセストークンが必要です。",
    "Twitch access token and login are required.": "Twitch のアクセストークンとログイン名が必要です。",
    "Platform chat connection is failed.": "配信先チャットの接続に失敗しました。"
  };
  const chatAuthMessage = code.startsWith("chat-platform-") ? lookup(chatAuth, message) : undefined;
  if (chatAuthMessage) {
    return chatAuthMessage;
  }
  if (code === "chat-platform-connection-failed") {
    // 上流は接続エラーの本文(platformChatConnection.message)をそのまま載せる。
    return withDetail("配信先チャットの接続に失敗しました", message);
  }

  if (code.includes("-oauth-")) {
    const oauth = localizeOAuthHealthMessage(message);
    if (oauth) {
      return oauth;
    }
  }

  return message;
};

const evidencePersistenceConditionHeadJa: Record<string, string> = {
  unavailable: "暗号化証跡ストレージを利用できません",
  loading: "暗号化証跡ストレージを読み込み中です",
  pending: "暗号化証跡の保存と読み戻しの確認を待っています"
};

const evidenceHistoryTargetJa: Record<string, string> = {
  "validation runs": "検証の記録",
  "session summaries": "セッションの概要"
};

const localizeEvidencePersistenceMessage = (message: string): string | null => {
  const exact: Record<string, string> = {
    "Encrypted evidence storage status is unavailable.": "暗号化証跡ストレージの状態を確認できません。",
    "Encrypted evidence storage status is invalid.": "暗号化証跡ストレージの状態が不正です。",
    "Encrypted evidence storage is unavailable.": "暗号化証跡ストレージを利用できません。",
    "Encrypted evidence storage is loading.": "暗号化証跡ストレージを読み込み中です。",
    "Encrypted validation and session evidence is still loading.": "暗号化された検証とセッションの証跡を、まだ読み込み中です。"
  };
  const exactMessage = lookup(exact, message);
  if (exactMessage) {
    return exactMessage;
  }
  // evidencePersistence.ts: `Encrypted evidence storage is unavailable for ${"validation runs" | "session summaries" | 両方}.`
  const forTargets = /^Encrypted evidence storage is unavailable for (.+)\.$/s.exec(message);
  if (forTargets) {
    const targets = (forTargets[1] ?? "")
      .split(" and ")
      .map((target) => lookup(evidenceHistoryTargetJa, target) ?? target)
      .join("と");
    return `暗号化証跡ストレージを利用できません(対象: ${targets})。`;
  }
  const pending = execUpstream(/^(\d+) validation or session evidence items? still await encrypted save and read-back verification\.$/, message);
  if (pending) {
    return `検証またはセッションの証跡 ${pending[1]} 件が、暗号化保存と読み戻しの確認を待っています。`;
  }
  const pendingSummary = execUpstream(/^(\d+) evidence items? await encrypted save and read-back verification\.$/, message);
  if (pendingSummary) {
    return `証跡 ${pendingSummary[1]} 件が、暗号化保存と読み戻しの確認を待っています。`;
  }
  return null;
};

export const localizePreflightIssue = (issue: StreamStartPreflightIssue): StreamStartPreflightIssue => ({
  ...issue,
  label: localizePreflightLabel(issue.label),
  message: redactDisplayText(localizePreflightMessage(issue)),
  recommendation: redactDisplayText(localizePreflightRecommendation(issue))
});

const localizePreflightRecommendation = (issue: StreamStartPreflightIssue): string => {
  if (issue.code === "avatar-face-tracking-not-production-ready" || issue.code === "avatar-face-tracking-disabled") {
    return faceTrackingText(issue.recommendation);
  }
  return localizePreflightRecommendationText(issue.recommendation);
};

/**
 * 上流の `${count} ${noun}${count === 1 ? "" : "s"}${rest}` 形式の文から件数を取り出す。
 * 取り出した件数で上流と同じ文を組み直し、原文と完全一致したときだけ件数を返す(0 件・先頭ゼロ・単複の食い違いは null)。
 */
const upstreamCount = (text: string, noun: string, rest: string): string | null => {
  const count = intAt(text, /^(\d+) /);
  if (count === null) {
    return null;
  }
  // 上流は blocked / warning のとき必ず 1 件以上を数える。0 件の文は上流の出力ではないので訳さない。
  const value = Number(count);
  return value > 0 && text === `${value} ${noun}${value === 1 ? "" : "s"}${rest}` ? String(value) : null;
};

/**
 * 不変条件: summary は streamStartPreflight.ts の createSummary が作る文と完全一致したときだけ訳す。
 * 上流が別の文を載せてきた場合は原文をそのまま返す。
 */
export const localizePreflightSummary = (report: StreamStartPreflightReport): string =>
  redactDisplayText(preflightSummaryText(report));

const preflightSummaryText = (report: StreamStartPreflightReport): string => {
  const { summary } = report;
  if (summary === "Launch preflight is ready.") {
    return "配信開始前チェックは完了しています。";
  }
  const blocks = upstreamCount(summary, "launch block", " before Go Live.");
  if (blocks !== null) {
    return `配信開始前の要対応が ${blocks} 件あります。`;
  }
  const warnings = upstreamCount(summary, "launch warning", " to review.");
  if (warnings !== null) {
    return `配信開始前の警告が ${warnings} 件あります。確認してください。`;
  }
  return summary;
};

const preflightPrimaryActionFallbacks = [
  "Resolve launch blocks before going live.",
  "Review warnings, then start when ready.",
  "Start the stream when you are ready."
];

/**
 * 不変条件: primaryAction は streamStartPreflight.ts の createPrimaryAction と同じ導出のときだけ訳す。
 * 既定文と完全一致するか、状態に応じた先頭の要対応・警告の recommendation と一致する場合に限る。
 */
export const localizePreflightPrimaryAction = (report: StreamStartPreflightReport): string =>
  redactDisplayText(preflightPrimaryActionText(report));

const preflightPrimaryActionText = (report: StreamStartPreflightReport): string => {
  const { primaryAction } = report;
  if (preflightPrimaryActionFallbacks.includes(primaryAction)) {
    return localizePreflightRecommendationText(primaryAction);
  }
  const first =
    report.status === "blocked" ? report.blocks[0] : report.status === "warning" ? report.warnings[0] : undefined;
  return first && first.recommendation === primaryAction ? localizePreflightRecommendation(first) : primaryAction;
};

export const localizeStreamStartPreflight = (report: StreamStartPreflightReport): StreamStartPreflightReport => ({
  ...report,
  summary: localizePreflightSummary(report),
  primaryAction: localizePreflightPrimaryAction(report),
  blocks: report.blocks.map(localizePreflightIssue),
  warnings: report.warnings.map(localizePreflightIssue),
  issues: report.issues.map(localizePreflightIssue)
});

export const localizeStreamStartPreflightBlockMessage = (report: StreamStartPreflightReport): string => {
  if (report.canStart) {
    return "配信開始前チェックを通過しました。";
  }
  const visible = report.blocks.slice(0, 3).map((issue) => localizePreflightIssue(issue).message);
  const remaining = report.blocks.length - visible.length;
  const suffix = remaining > 0 ? `(ほか ${remaining} 件)` : "";
  return `配信開始前チェックで停止しました: ${visible.join(" / ")}${suffix}`;
};

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------

const diagnosticLabelJa: Record<string, string> = {
  serverUrl: "配信先",
  quality: "画質",
  scene: "シーン",
  security: "セキュリティ",
  micEffects: "マイク",
  faceTracking: "フェイストラッキング",
  Transport: "通信方式",
  Endpoint: "エンドポイント",
  "Stream key": "ストリームキー",
  Scene: "シーン",
  Engine: "エンジン",
  Telemetry: "テレメトリ",
  Bitrate: "ビットレート",
  FPS: "フレームレート",
  "Dropped frames": "ドロップフレーム",
  Reconnect: "再接続",
  "Quality incidents": "画質インシデント",
  "Quality advisor": "画質アドバイザー",
  "Face tracking": "フェイストラッキング",
  "Native composition": "ネイティブ合成",
  "Audio monitor route": "モニター音声の経路",
  "Broadcast mixer": "配信ミキサー",
  "Audio peak guard": "音量ピーク保護",
  "Audio silence guard": "無音検知",
  "Text overlays": "テキストオーバーレイ",
  "Live captions": "ライブ字幕",
  "Native runtime": "ネイティブランタイム",
  "Health history": "配信状態の履歴",
  Recovery: "自動復旧"
};

export const localizeDiagnosticLabel = (label: string): string =>
  label === "streamKey" ? "ストリームキー" : redactDisplayText(lookup(diagnosticLabelJa, label) ?? label);

const recoveryMessageJa: Record<string, string> = {
  "Automatic recovery policy is disabled.": "自動復旧は無効です。",
  "The native publisher is managing reconnection.": "ネイティブ配信側が再接続を管理しています。",
  "The native publisher failed. Review the stream error before starting again.":
    "ネイティブ配信が失敗しました。もう一度始める前に、配信のエラーを確認してください。",
  "Live telemetry is below the recovery threshold; reconnect if this persists.":
    "ライブのテレメトリが復旧のしきい値を下回っています。続く場合は再接続してください。",
  "Recovery policy is monitoring degraded live telemetry.": "ライブのテレメトリの低下を監視しています。",
  "Recovery policy is armed and live telemetry is healthy.": "自動復旧は待機中で、ライブのテレメトリは良好です。",
  "No stream health history captured yet.": "配信状態の履歴はまだありません。",
  "Collecting stream health history.": "配信状態の履歴を収集中です。"
};

const localizeRecoveryLikeText = (text: string): string | null => {
  const known = lookup(recoveryMessageJa, text);
  if (known) {
    return known;
  }
  let match = /^Recovery policy is standing by while the engine is (\S+)\.$/.exec(text);
  if (match) {
    return `エンジンが${lookup(engineStatusJa, match[1] ?? "") ?? match[1]}のため、自動復旧は待機しています。`;
  }
  match = execUpstream(/^Recovery attempts exhausted after (\d+)\/(\d+) retries\.$/, text);
  if (match) {
    return `再試行の上限に達しました(${match[1]}/${match[2]} 回)。`;
  }
  match = /^Engine failed\. Reconnect can be attempted in (.+)\.$/.exec(text);
  if (match) {
    return `エンジンが失敗しました。${match[1]} 後に再接続を試せます。`;
  }
  match = execUpstream(/^Reconnect attempt (\d+)\/(\d+) is in progress\.$/, text);
  if (match) {
    return `再接続を試行中です(${match[1]}/${match[2]} 回目)。`;
  }
  return null;
};

const nativeRuntimeFixedJa: Record<string, string> = {
  "native-runtime-unavailable": "ネイティブランタイムのテレメトリはまだ取得できません。",
  "native-runtime-stale": "ネイティブランタイムのテレメトリが古くなっています。",
  "native-runtime-continuity-unavailable": "配信中ですが、ネイティブのメディア継続性のテレメトリを取得できません。",
  "native-runtime-av-sync-unavailable": "配信中ですが、ネイティブ RTMP の映像と音声のタイムスタンプのずれを取得できません。",
  "native-runtime-av-sync-warming-up": "ネイティブ RTMP の映像と音声のずれを測るため、両方のトラックを待っています。"
};

const nativeRuntimeFixedEnglish: Record<string, string> = {
  "native-runtime-unavailable": "Native runtime telemetry is not available yet.",
  "native-runtime-stale": "Native runtime telemetry is stale.",
  "native-runtime-continuity-unavailable": "Native media continuity telemetry is unavailable while the publisher is active.",
  "native-runtime-av-sync-unavailable":
    "Native RTMP A/V timestamp drift telemetry is unavailable while the publisher is active.",
  "native-runtime-av-sync-warming-up": "Native RTMP A/V timestamp drift telemetry is waiting for both media tracks."
};

const localizeNativeRuntimeMessage = (code: string, message: string): string | null => {
  const fixed = verifiedByCode(nativeRuntimeFixedJa, nativeRuntimeFixedEnglish, code, message);
  if (fixed) {
    return fixed;
  }
  switch (code) {
    // streamDiagnostics.ts のテンプレート全体に一致したときだけ訳し、測定値は小数も含めてそのまま残す。
    case "native-runtime-congested":
      return templated(
        message,
        /^Native publisher is congested with (\d+)\/(\d+) queued items\.$/,
        (match) => `ネイティブ配信が混雑しています。待機中のデータは ${match[1]}/${match[2]} 件です。`,
        "ネイティブ配信が混雑しています"
      );
    case "native-runtime-continuity-warming-up":
      return templated(
        message,
        /^Native media continuity watchdog is warming up for (\d+(?:\.\d+)?) ms\.$/,
        (match) => `ネイティブのメディア継続性の監視を準備中です(${match[1]} ms)。`,
        "ネイティブのメディア継続性の監視を準備中です"
      );
    case "native-runtime-live2d-render-latency":
      return templated(
        message,
        /^Native Live2D rendering reached (\d+(?:\.\d+)?) ms; keep render attempts at or below 1000 ms\.$/,
        (match) => `ネイティブの Live2D 描画が ${match[1]} ms に達しました。描画 1 回を 1000 ms 以内に収めてください。`,
        "ネイティブの Live2D 描画に時間がかかっています"
      );
    case "native-runtime-vrm-render-latency":
      return templated(
        message,
        /^Native VRM rendering reached (\d+(?:\.\d+)?) ms; keep render attempts at or below 1000 ms\.$/,
        (match) => `ネイティブの VRM 描画が ${match[1]} ms に達しました。描画 1 回を 1000 ms 以内に収めてください。`,
        "ネイティブの VRM 描画に時間がかかっています"
      );
    default:
      return null;
  }
};

export const localizeQualityIncidentSummary = (summary: string): string => redactDisplayText(qualityIncidentSummaryText(summary));

const qualityIncidentSummaryText = (summary: string): string => {
  if (summary === "No active quality incidents.") {
    return "現在、画質のインシデントはありません。";
  }
  const both = execUpstream(/^(\d+) critical quality incidents? and (\d+) warnings? active\.$/, summary);
  if (both) {
    return `重大な画質インシデントが ${both[1]} 件、警告が ${both[2]} 件発生しています。`;
  }
  const warnings = execUpstream(/^(\d+) quality warnings? active\.$/, summary);
  if (warnings) {
    return `画質の警告が ${warnings[1]} 件発生しています。`;
  }
  return summary;
};

const localizeAudioGuardSummary = (summary: string): string | null => {
  if (summary === "Native broadcast PCM peak/clipping telemetry is stale.") {
    return "ネイティブ配信音声のピークとクリップのテレメトリが古くなっています。";
  }
  let match = /^Native broadcast PCM is clipping at (.+)% of measured samples\.$/.exec(summary);
  if (match) {
    return `ネイティブ配信音声の測定サンプルの ${match[1]}% で音が割れています。`;
  }
  match = /^Native mic limiter is catching (.+)% of processed samples\.$/.exec(summary);
  if (match) {
    return `ネイティブのマイクリミッターが、処理したサンプルの ${match[1]}% を抑えています。`;
  }
  match = execUpstream(/^Native broadcast PCM recorded (\d+) clipped samples? \((.+)\)\.$/, summary);
  if (match) {
    return `ネイティブ配信音声でクリップしたサンプルが ${match[1]} 件ありました(${match[2]})。`;
  }
  match = execUpstream(/^Last session peaked at (\d+)% with (\d+) clipped meter samples?\.$/, summary);
  if (match) {
    return `前回のセッションのピークは ${match[1]}% で、クリップしたメーターのサンプルは ${match[2]} 件でした。`;
  }
  return null;
};

/** streamDiagnostics.ts が各コードで出す英文(完全一致の確認用)。 */
const diagnosticFixedEnglish: Record<string, string> = {
  "transport-secure": "RTMPS is selected.",
  "transport-plain-rtmp": "RTMP is unencrypted. Prefer RTMPS when the platform supports it.",
  "endpoint-invalid": "Endpoint host could not be parsed.",
  "stream-key-present": "Stream key is present and redacted in diagnostics.",
  "stream-key-missing": "Stream key is required before publishing.",
  "scene-empty": "0 visible sources ready.",
  "telemetry-idle": "Live telemetry will appear after the stream starts.",
  "telemetry-bitrate-ok": "Current bitrate is within the expected range.",
  "telemetry-fps-ok": "Current FPS is close to target.",
  "telemetry-drops-idle": "No dropped-frame telemetry yet.",
  "telemetry-drops-ok": "No dropped frames reported.",
  "telemetry-reconnects-ok": "No reconnect attempts reported.",
  "engine-failed": "Streaming engine is in failed state."
};

/**
 * streamDiagnostics.ts の createEngineStateCheck が出すエンジン系コードの許可リスト(StreamStatus 全 6 状態)。
 * failed / preparing / stopping は個別の文言、それ以外は `Streaming engine state is ${status}.` を使う。
 * ここにない `engine-*` コードは項目名も文言も翻訳しない。
 */
const engineStateCheckStatus: Record<string, string> = {
  "engine-idle": "idle",
  "engine-live": "live",
  "engine-reconnecting": "reconnecting"
};

const knownEngineCheckCodes = new Set([
  "engine-failed",
  "engine-preparing",
  "engine-stopping",
  ...Object.keys(engineStateCheckStatus)
]);

const diagnosticMessageByCode = (check: DiagnosticCheck): string | null => {
  const { code, message } = check;

  if (code.startsWith("readiness-")) {
    return readinessMessageByCode(code.slice("readiness-".length), message);
  }

  const fixed: Record<string, string> = {
    "transport-secure": "RTMPS を選択しています。",
    "transport-plain-rtmp": "RTMP は暗号化されません。配信先が対応していれば RTMPS を使ってください。",
    "endpoint-invalid": "エンドポイントのホストを解析できません。",
    "stream-key-present": "ストリームキーは設定済みです。診断では伏せ字で表示されます。",
    "stream-key-missing": "配信前にストリームキーが必要です。",
    "scene-empty": "表示中のソースがありません。",
    "telemetry-idle": "配信を開始すると、ライブのテレメトリが表示されます。",
    "telemetry-bitrate-ok": "現在のビットレートは想定の範囲内です。",
    "telemetry-fps-ok": "現在の FPS は目標に近い値です。",
    "telemetry-drops-idle": "ドロップフレームのテレメトリはまだありません。",
    "telemetry-drops-ok": "ドロップフレームは報告されていません。",
    "telemetry-reconnects-ok": "再接続の試行は報告されていません。",
    "engine-failed": "配信エンジンが失敗状態です。"
  };
  if (code === "engine-failed" && message !== "Streaming engine is in failed state.") {
    // 上流は health.message(失敗理由)を載せる。汎用文に丸めず原文のまま出す。
    return null;
  }
  const fixedMessage = verifiedByCode(fixed, diagnosticFixedEnglish, code, message);
  if (fixedMessage) {
    return fixedMessage;
  }

  switch (code) {
    case "scene-visible":
      return templated(
        message,
        /^(\d+) visible sources? ready\.$/,
        (match) => `表示中のソース ${match[1]} 件が準備できています。`,
        "表示中のソースが準備できています"
      );
    case "engine-preparing":
    case "engine-stopping": {
      // 既定文 `Streaming engine is ${status}.` だけを訳す。失敗理由などの具体的な文言は原文を添えて残す。
      const status = code.slice("engine-".length);
      const statusLabel = lookup(engineStatusJa, status) ?? status;
      return message === `Streaming engine is ${status}.`
        ? `配信エンジンは${statusLabel}です。`
        : withDetail(`配信エンジン${statusLabel}`, message);
    }
    case "telemetry-bitrate-low":
      return templated(
        message,
        /^Current bitrate is below 75% of target video bitrate \((\d+(?:\.\d+)?) kbps\)\.$/,
        (match) => `現在のビットレートが目標映像ビットレートの 75%(${match[1]} kbps)を下回っています。`,
        "現在のビットレートが目標を下回っています"
      );
    case "telemetry-fps-idle":
      return templated(
        message,
        /^(\d+(?:\.\d+)?) fps target configured\.$/,
        (match) => `目標は ${match[1]} fps です。`,
        "目標の FPS"
      );
    case "telemetry-fps-low":
      return templated(
        message,
        /^Current FPS is below target \((\d+(?:\.\d+)?)\)\.$/,
        (match) => `現在の FPS が目標(${match[1]})を下回っています。`,
        "現在の FPS が目標を下回っています"
      );
    case "telemetry-drops-present":
      return templated(
        message,
        /^(\d+) dropped frames? reported\.$/,
        (match) => `ドロップフレームが ${match[1]} 件報告されています。`,
        "ドロップフレームが報告されています"
      );
    case "telemetry-reconnects":
      return templated(
        message,
        /^(\d+) reconnect attempts? reported\.$/,
        (match) => `再接続の試行が ${match[1]} 回報告されています。`,
        "再接続の試行が報告されています"
      );
    case "broadcast-mixer-silent":
    case "broadcast-mixer-mic-muted":
      return localizeBroadcastMixerMessage(code, message);
    default:
      break;
  }

  const engineState = lookup(engineStateCheckStatus, code);
  if (engineState !== undefined) {
    // 上流の `Streaming engine state is ${status}.` とコードの状態が一致したときだけ訳す。それ以外は原文を残す。
    const statusLabel = lookup(engineStatusJa, engineState);
    return statusLabel && message === `Streaming engine state is ${engineState}.` ? `配信エンジンの状態: ${statusLabel}` : null;
  }
  if (code.startsWith("quality-incidents-")) {
    return localizeQualityIncidentSummary(message);
  }
  if (code.startsWith("broadcast-audio-guard-")) {
    return localizeAudioGuardSummary(message);
  }
  if (code.startsWith("quality-advisor-")) {
    return localizeAdvisorSummary(message);
  }
  if (code.startsWith("face-tracking-")) {
    return faceTrackingText(message);
  }
  if (code.startsWith("native-composition-")) {
    return localizeNativeCompositionSummary(message);
  }
  if (code.startsWith("native-runtime-")) {
    return localizeNativeRuntimeMessage(code, message);
  }
  if (code.startsWith("recovery-") || code.startsWith("history-")) {
    return localizeRecoveryLikeText(message);
  }
  return null;
};

export const localizeDiagnosticCheck = (check: DiagnosticCheck): DiagnosticCheck =>
  check.code.startsWith("engine-") && !knownEngineCheckCodes.has(check.code)
    ? { ...check, label: redactDisplayText(check.label), message: redactDisplayText(check.message) }
    : {
        ...check,
        label: localizeDiagnosticLabel(check.label),
        message: redactDisplayText(diagnosticMessageByCode(check) ?? check.message)
      };

export const localizeDiagnosticSummary = (diagnostics: Pick<StreamDiagnostics, "status" | "summary" | "checks">): string =>
  redactDisplayText(diagnosticSummaryText(diagnostics));

const diagnosticSummaryText = (diagnostics: Pick<StreamDiagnostics, "status" | "summary" | "checks">): string => {
  if (diagnostics.status === "fail") {
    const count = intAt(diagnostics.summary, /^(\d+) blocking diagnostics? before live\.$/);
    if (count === null && diagnostics.summary.trim()) {
      return withDetail("配信前に解消が必要な診断があります", diagnostics.summary);
    }
    return `配信前に解消が必要な診断が ${count ?? diagnostics.checks.filter((check) => check.status === "fail").length} 件あります。`;
  }
  if (diagnostics.status === "warn") {
    const count = intAt(diagnostics.summary, /^(\d+) diagnostic warnings? to review\.$/);
    if (count === null && diagnostics.summary.trim()) {
      return withDetail("確認が必要な診断の警告があります", diagnostics.summary);
    }
    return `確認が必要な診断の警告が ${count ?? diagnostics.checks.filter((check) => check.status === "warn").length} 件あります。`;
  }
  if (diagnostics.summary === "Diagnostics are clean for the configured target.") {
    return "設定した配信先に対して、診断に問題はありません。";
  }
  return diagnostics.status === "pass" && !diagnostics.summary.trim()
    ? "設定した配信先に対して、診断に問題はありません。"
    : diagnostics.summary;
};

// ---------------------------------------------------------------------------
// Quality advisor
// ---------------------------------------------------------------------------

const advisorActionLabelJa: Record<StreamQualityAdvisorAction, string> = {
  maintain: "現状維持",
  monitor: "様子見",
  "lower-quality": "画質を下げる",
  reconnect: "再接続",
  stop: "停止"
};

export const qualityAdvisorActionLabel = (action: StreamQualityAdvisorAction): string =>
  lookup(advisorActionLabelJa, action) ?? action;

const localizeAdvisorSummary = (summary: string): string => {
  const exact: Record<string, string> = {
    "Stop recommended before quality tuning.": "画質を調整する前に、配信の停止をおすすめします。",
    "Stop recommended for device safety.": "端末保護のため、配信の停止をおすすめします。",
    "Stop recommended for critical memory pressure.": "メモリ不足が深刻なため、配信の停止をおすすめします。",
    "Network connection is unavailable.": "ネットワークに接続できません。",
    "Stop recommended for an encoder resolution mismatch.": "エンコーダーの解像度が一致しないため、配信の停止をおすすめします。",
    "Stop recommended because encoder FPS exceeds the selected target.":
      "エンコーダーの FPS が選択した目標を超えているため、配信の停止をおすすめします。",
    "Stop recommended for an unclassified encoder FPS mismatch.":
      "エンコーダーの FPS が一致しないため、配信の停止をおすすめします。",
    "Measured encoder FPS is below the supported frame-rate range.": "測定したエンコーダーの FPS が、対応するフレームレートの範囲を下回っています。",
    "Native encoder output proof is missing.": "ネイティブエンコーダーの出力の証跡がありません。",
    "Telemetry is missing during a live session.": "配信中にテレメトリを取得できていません。",
    "Lower quality is recommended for the next attempt.": "次回は画質を下げることをおすすめします。",
    "Stream quality is unstable; no lower target was selected.": "配信品質が不安定ですが、下げる候補の画質は選べませんでした。",
    "Monitor quality before changing profile.": "プロファイルを変える前に、画質の状況を見守ってください。",
    "Current quality target is acceptable.": "現在の画質の目標で問題ありません。"
  };
  return lookup(exact, summary) ?? summary;
};

const localizeAdvisorRecommendation = (text: string): string => {
  const exact: Record<string, string> = {
    "Stop the stream, verify ingest health, then restart with the suggested lower quality target.":
      "配信を停止し、取り込みの状態を確認してから、提案された低めの画質で再開してください。",
    "Stop the stream and verify ingest health before restarting.": "配信を停止し、取り込みの状態を確認してから再開してください。",
    "Cool the device or connect stable power before continuing. Do not rely on an automatic quality change when shutdown risk is critical.":
      "続ける前に端末を冷ますか、安定した電源につないでください。強制終了の危険が高いときは、自動の画質変更に頼らないでください。",
    "Stop the stream, close other apps, then restart with fewer scene sources and the suggested lower quality target.":
      "配信を停止して他のアプリを閉じ、シーンのソースを減らし、提案された低めの画質で再開してください。",
    "Stop the stream, close other apps, then restart with fewer scene sources.":
      "配信を停止して他のアプリを閉じ、シーンのソースを減らして再開してください。",
    "Check the device network path, restore connectivity, then reconnect the stream.":
      "端末のネットワーク経路を確認して接続を回復し、配信を再接続してください。",
    "Stop and recreate the native encoder with the selected resolution. Run the device encoder check before another public stream if the mismatch repeats.":
      "配信を停止し、選択した解像度でネイティブエンコーダーを作り直してください。繰り返す場合は、次の公開配信の前に端末エンコーダーの確認を実行してください。",
    "Stop and recreate the native encoder with the selected frame rate. Run the device encoder check before another public stream if the mismatch repeats.":
      "配信を停止し、選択したフレームレートでネイティブエンコーダーを作り直してください。繰り返す場合は、次の公開配信の前に端末エンコーダーの確認を実行してください。",
    "Stop, then reduce scene load or output resolution before restarting and rechecking the measured frame rate.":
      "配信を停止し、シーンの負荷か出力解像度を下げてから再開し、測定したフレームレートを再確認してください。",
    "Reconnect once to request fresh publisher evidence. Stop and restart the encoder if H.264/AAC output proof still does not appear.":
      "一度再接続して、新しい配信の証跡を取得してください。それでも H.264/AAC の出力の証跡が出ない場合は、エンコーダーを停止して再開してください。",
    "Reconnect first. If missing telemetry repeats, restart with the suggested lower quality target.":
      "まず再接続してください。テレメトリの欠落が続く場合は、提案された低めの画質で再開してください。",
    "Reconnect first. If telemetry is still missing, stop and check encoder output before restarting.":
      "まず再接続してください。テレメトリがまだ取得できない場合は、停止してエンコーダーの出力を確認してから再開してください。",
    "Check upload stability and reduce scene load before the next stream.":
      "次の配信の前に、アップロードの安定性を確認し、シーンの負荷を下げてください。",
    "Hold current settings briefly. If warnings persist, check upload stability and reduce scene load.":
      "しばらく現在の設定を保ってください。警告が続く場合は、アップロードの安定性を確認し、シーンの負荷を下げてください。",
    "Keep the current target as the known-good baseline.": "現在の目標を、動作確認済みの基準として維持してください。"
  };
  const exactText = lookup(exact, text);
  if (exactText) {
    return exactText;
  }
  let match = execUpstream(/^Use (.+) or an equivalent (\d+(?:\.\d+)?) kbps \/ (\d+(?:\.\d+)?) fps target before the next long stream\.$/, text);
  if (match) {
    return `次の長時間配信の前に、${match[1]} か、同等の ${match[2]} kbps / ${match[3]} fps の目標に切り替えてください。`;
  }
  match = /^Hold current settings briefly\. If warnings persist, switch to (.+)\.$/.exec(text);
  if (match) {
    return `しばらく現在の設定を保ってください。警告が続く場合は、${match[1]} に切り替えてください。`;
  }
  return text;
};

const localizeAdvisorReason = (text: string): string => {
  if (!text) {
    return text;
  }
  const recovery = localizeRecoveryLikeText(text);
  if (recovery) {
    return recovery;
  }
  return text;
};

export type LocalizedStreamQualityAdvisor = StreamQualityAdvisorRecommendation & { actionLabel: string };

export const localizeQualityAdvisor = (advisor: StreamQualityAdvisorRecommendation): LocalizedStreamQualityAdvisor => ({
  ...advisor,
  actionLabel: qualityAdvisorActionLabel(advisor.action),
  summary: redactDisplayText(localizeAdvisorSummary(advisor.summary)),
  reason: redactDisplayText(localizeAdvisorReason(advisor.reason)),
  recommendation: redactDisplayText(localizeAdvisorRecommendation(advisor.recommendation))
});

// ---------------------------------------------------------------------------
// Platform quality guidance
// ---------------------------------------------------------------------------

export const localizePlatformQualityRecommendation = (
  recommendation: PlatformQualityRecommendation
): PlatformQualityRecommendation => {
  const localizeChange = (change: string): string => {
    const match = /^(Resolution|Frame rate|Video bitrate|Audio bitrate|Keyframe interval|Rate control): (.+) to (.+)$/.exec(change);
    if (!match) {
      return change;
    }
    const label: Record<string, string> = {
      Resolution: "解像度",
      "Frame rate": "フレームレート",
      "Video bitrate": "映像ビットレート",
      "Audio bitrate": "音声ビットレート",
      "Keyframe interval": "キーフレーム間隔",
      "Rate control": "レート制御"
    };
    return `${lookup(label, match[1] ?? "") ?? match[1]}: ${match[2]} から ${match[3]}`;
  };

  let summary = recommendation.summary;
  if (summary === "Platform quality guidance does not apply to a custom destination.") {
    summary = "カスタム配信先には、配信先別の画質の目安はありません。";
  } else if (summary === "Current quality matches the 24 fps custom-ingest target; private Twitch ingest validation is required.") {
    summary = "現在の画質は 24 fps のカスタム取り込みの目標と一致しています。Twitch の非公開取り込みでの検証が必要です。";
  } else {
    let match = /^Adjust quality to (.+); private Twitch ingest validation is required\.$/.exec(summary);
    if (match) {
      summary = `画質を ${match[1]} に合わせてください。Twitch の非公開取り込みでの検証が必要です。`;
    } else {
      match = /^Current quality matches (.+) guidance\.$/.exec(summary);
      if (match) {
        summary = `現在の画質は ${match[1]} の目安と一致しています。`;
      } else {
        match = /^Adjust quality to (.+)\.$/.exec(summary);
        if (match) {
          summary = `画質を ${match[1]} に合わせてください。`;
        }
      }
    }
  }

  const sourceLabelJa: Record<string, string> = {
    "YouTube H.264 live guidance": "YouTube の H.264 ライブ配信の目安",
    "Twitch classic broadcast guidance": "Twitch の標準配信の目安",
    "MobileLiveCaster custom-ingest target": "MobileLiveCaster のカスタム取り込みの目標"
  };

  return {
    ...recommendation,
    summary: redactDisplayText(summary),
    sourceLabel: recommendation.sourceLabel
      ? redactDisplayText(lookup(sourceLabelJa, recommendation.sourceLabel) ?? recommendation.sourceLabel)
      : null,
    changes: recommendation.changes.map((change) => redactDisplayText(localizeChange(change)))
  };
};

// ---------------------------------------------------------------------------
// Platform publishing (YouTube broadcast transition) preflight
// ---------------------------------------------------------------------------

const transitionLabelJa = (status: string): string =>
  status === "Test" ? "テスト" : status === "Live" ? "ライブ" : status === "Complete" ? "終了" : status;

/** platformPublishingPreflight.ts が各コードで出す英文(完全一致の確認用)。 */
const publishingFixedEnglish: Record<string, string> = {
  "youtube-transition-wrong-destination": "YouTube broadcast transitions require a YouTube Live destination.",
  "youtube-transition-missing-broadcast": "No YouTube broadcast is selected.",
  "youtube-transition-missing-stream": "No YouTube live stream is bound to this broadcast.",
  "youtube-transition-status-unchecked": "YouTube broadcast and ingest status have not been refreshed in this profile.",
  "youtube-transition-status-invalid": "YouTube status timestamp is invalid.",
  "youtube-transition-testing-after-complete": "This YouTube broadcast is already complete.",
  "youtube-transition-testing-while-live": "This YouTube broadcast is already live.",
  "youtube-transition-testing-health-unknown": "YouTube ingest health has not been refreshed yet.",
  "youtube-transition-testing-health-warning": "YouTube ingest health is reporting warnings.",
  "youtube-transition-live-public-validation":
    "This public YouTube broadcast cannot go live until commercial validation is ready.",
  "youtube-transition-live-unlisted-validation": "This unlisted YouTube broadcast is not fully commercially validated.",
  "youtube-transition-live-needs-testing": "YouTube Live transition requires the broadcast to be in testing first.",
  "youtube-transition-live-local-not-streaming": "The local encoder is not streaming to YouTube yet.",
  "youtube-transition-live-ingest-inactive": "YouTube ingest is not active.",
  "youtube-transition-live-health-not-ok": "YouTube ingest health is not clean enough for a live transition.",
  "youtube-transition-live-public-checklist-missing":
    "The public launch checklist was not available for this Live transition.",
  "youtube-transition-already-complete": "This YouTube broadcast is already complete.",
  "youtube-transition-complete-local-active": "The local encoder is still active.",
  "youtube-transition-complete-status-unknown":
    "The current YouTube broadcast lifecycle state has not been confirmed as live or testing."
};

/** publicLaunchChecklist.ts の項目名。 */
const checklistLabelJa: Record<string, string> = {
  "Avatar tracking": "アバター追跡",
  "Chat readout": "コメント読み上げ",
  "Commercial evidence": "商用検証の証跡",
  "Destination and scene": "配信先とシーン",
  "Engine state": "エンジンの状態",
  "Live captions": "ライブ字幕",
  "Mic FX monitor": "マイクエフェクトのモニター",
  "Platform dashboard": "配信先ダッシュボード",
  "Text overlays": "テキストオーバーレイ"
};

const checklistDetailJa: Record<string, string> = {
  "No visible avatar source is active in this scene.": "このシーンで有効な表示中のアバターソースがありません。",
  "Platform chat is disabled, so YouTube Live or Twitch comments will not be fetched for readout.":
    "配信先チャットが無効なため、読み上げ用に YouTube Live や Twitch のコメントを取得しません。",
  "Platform chat is configured, but spoken comment readout is disabled.":
    "配信先チャットは設定済みですが、コメントの読み上げが無効です。",
  "Mic effects are disabled, so the public voice chain is not being monitored.":
    "マイクエフェクトが無効なため、公開配信の音声経路をモニターしていません。",
  "Self-monitoring is enabled but muted.": "セルフモニターは有効ですが、ミュートされています。"
};

/** チェックリストの詳細文は既知の文言だけ訳し、それ以外は原文のまま残す。 */
const localizeChecklistDetail = (detail: string): string => {
  const known = lookup(checklistDetailJa, detail);
  if (known) {
    return known;
  }
  const faceTracking = faceTrackingText(detail);
  if (faceTracking !== detail) {
    return faceTracking;
  }
  return localizeEvidencePersistenceMessage(detail) ?? detail;
};

/** `${label}: ${detail}` 形式の公開前チェック項目を、項目名と原因を保ったまま日本語化する。 */
const localizeChecklistBlocker = (text: string): string => {
  const separator = text.indexOf(": ");
  if (separator > 0) {
    const label = text.slice(0, separator);
    const labelJa = lookup(checklistLabelJa, label);
    if (labelJa) {
      return `${labelJa}: ${localizeChecklistDetail(text.slice(separator + 2))}`;
    }
  }
  return localizeChecklistDetail(text);
};

const publishingMessageByCode = (issue: Pick<PlatformPublishingPreflightIssue, "code" | "message">): string => {
  const { code, message } = issue;
  const fixed: Record<string, string> = {
    "youtube-transition-wrong-destination": "YouTube の配信枠の切り替えには、配信先を YouTube Live にする必要があります。",
    "youtube-transition-missing-broadcast": "YouTube の配信枠が選択されていません。",
    "youtube-transition-missing-stream": "この配信枠に YouTube のライブストリームが紐付いていません。",
    "youtube-transition-status-unchecked": "YouTube の配信枠と取り込みの状態が、このプロファイルでまだ更新されていません。",
    "youtube-transition-status-invalid": "YouTube の状態の時刻が不正です。",
    "youtube-transition-testing-after-complete": "この YouTube の配信枠はすでに終了しています。",
    "youtube-transition-testing-while-live": "この YouTube の配信枠はすでにライブ中です。",
    "youtube-transition-testing-health-unknown": "YouTube の取り込みの状態が、まだ更新されていません。",
    "youtube-transition-testing-health-warning": "YouTube の取り込みの状態に警告が出ています。",
    "youtube-transition-live-public-validation": "この公開の YouTube 配信枠は、商用検証が整うまでライブにできません。",
    "youtube-transition-live-unlisted-validation": "この限定公開の YouTube 配信枠は、商用検証が完全には整っていません。",
    "youtube-transition-live-needs-testing": "YouTube のライブへの切り替えには、先に配信枠をテスト状態にする必要があります。",
    "youtube-transition-live-local-not-streaming": "ローカルのエンコーダーが、まだ YouTube へ配信していません。",
    "youtube-transition-live-ingest-inactive": "YouTube の取り込みが有効になっていません。",
    "youtube-transition-live-health-not-ok": "YouTube の取り込みの状態が、ライブへの切り替えに十分な水準ではありません。",
    "youtube-transition-live-public-checklist-missing": "このライブへの切り替えでは、公開前チェックリストを取得できませんでした。",
    "youtube-transition-already-complete": "この YouTube の配信枠はすでに終了しています。",
    "youtube-transition-complete-local-active": "ローカルのエンコーダーがまだ動作中です。",
    "youtube-transition-complete-status-unknown":
      "現在の YouTube の配信枠が、ライブまたはテスト状態であることを確認できていません。"
  };
  const fixedMessage = verifiedByCode(fixed, publishingFixedEnglish, code, message);
  if (fixedMessage) {
    return fixedMessage;
  }
  if (code === "youtube-transition-privacy-mismatch") {
    const match = /^YouTube broadcast privacy is (.+), but the app is configured for (.+)\.$/.exec(message);
    return match
      ? `YouTube の配信枠の公開設定は ${match[1]} ですが、アプリの設定は ${match[2]} です。`
      : withDetail("YouTube の配信枠の公開設定が、アプリの設定と一致していません", message);
  }
  if (code === "youtube-transition-bound-stream-mismatch") {
    const match = /^YouTube broadcast is bound to stream (.+), but the app stream key is for (.+)\.$/.exec(message);
    return match
      ? `YouTube の配信枠はストリーム ${match[1]} に紐付いていますが、アプリのストリームキーは ${match[2]} 用です。`
      : withDetail("YouTube の配信枠が紐付いているストリームと、アプリのストリームキーが一致していません", message);
  }
  if (code === "youtube-transition-status-stale") {
    return templated(
      message,
      /^YouTube broadcast and ingest status are (\d+) minutes old\.$/,
      (match) => `YouTube の配信枠と取り込みの状態が ${match[1]} 分前のものです。`,
      "YouTube の配信枠と取り込みの状態が古くなっています"
    );
  }
  if (code === "youtube-transition-live-public-checklist-blocked") {
    // 上流: `Public launch checklist still has N public visibility blocker(s): ${label}: ${detail}`
    // 件数だけに丸めず、最初の項目の名前と原因を必ず残す。
    const match = execUpstream(/^Public launch checklist still has (\d+) public visibility blockers?: (.*)$/s, message);
    if (!match) {
      return withDetail("公開前チェックリストに、公開を妨げる項目が残っています", message);
    }
    const blocker = localizeChecklistBlocker(match[2] ?? "");
    const head = `公開前チェックリストに、公開を妨げる項目が ${match[1]} 件残っています`;
    return blocker ? `${head}: ${blocker}` : `${head}。`;
  }
  if (code.startsWith("youtube-transition-oauth-")) {
    return localizeOAuthHealthMessage(message) ?? message;
  }
  return message;
};

const publishingRecommendationJa: Record<string, string> = {
  "Switch the destination to YouTube Live before changing broadcast lifecycle state.":
    "配信枠の状態を切り替える前に、配信先を YouTube Live に変更してください。",
  "Create and bind a YouTube broadcast before changing lifecycle state.":
    "状態を切り替える前に、YouTube の配信枠を作成して紐付けてください。",
  "Create or sync a YouTube stream key, then create a bound broadcast.":
    "YouTube のストリームキーを作成または同期してから、紐付いた配信枠を作成してください。",
  "Refresh or recreate the YouTube broadcast so dashboard privacy matches the app setting before changing lifecycle state.":
    "状態を切り替える前に、YouTube の配信枠を更新または作り直し、ダッシュボードの公開設定をアプリの設定に合わせてください。",
  "Recreate or rebind the YouTube broadcast after syncing the stream key so lifecycle transitions target the same stream ID.":
    "ストリームキーを同期してから配信枠を作り直すか紐付け直し、状態の切り替えが同じストリーム ID を対象にするようにしてください。",
  "Refresh YouTube status before changing the broadcast lifecycle state.":
    "配信枠の状態を切り替える前に、YouTube の状態を更新してください。",
  "Create a new broadcast before running another test transition.":
    "もう一度テストへ切り替える前に、新しい配信枠を作成してください。",
  "Use Complete when you are ready to end the live broadcast.": "ライブを終えるときは「終了」を使ってください。",
  "Refresh YouTube status after starting the encoder so the monitor stream health is visible.":
    "エンコーダーを開始したあとに YouTube の状態を更新し、モニターストリームの状態を確認できるようにしてください。",
  "Review the YouTube health issues before moving from test to live.":
    "テストからライブへ切り替える前に、YouTube の取り込みの警告を確認してください。",
  "Record fresh iOS and Android validation evidence before going public.":
    "公開する前に、iOS と Android の新しい検証の記録を残してください。",
  "Keep the stream controlled and avoid sharing it until commercial validation is ready.":
    "商用検証が整うまで、配信を管理された範囲にとどめ、共有しないでください。",
  "Move the broadcast to Test, confirm preview and ingest health, then go Live.":
    "配信枠をテストに切り替え、プレビューと取り込みの状態を確認してから、ライブにしてください。",
  "Press Go Live and wait for the local stream to become live before transitioning the YouTube broadcast.":
    "「配信開始」を押し、ローカルの配信がライブになるまで待ってから、YouTube の配信枠を切り替えてください。",
  "Refresh YouTube status after the encoder is live and wait for stream status to become active.":
    "エンコーダーがライブになってから YouTube の状態を更新し、ストリームが有効になるまで待ってください。",
  "Resolve YouTube health warnings before transitioning the broadcast to live.":
    "配信枠をライブに切り替える前に、YouTube の取り込みの警告を解消してください。",
  "Refresh diagnostics and confirm the public launch checklist before making the broadcast visible.":
    "配信枠を公開する前に、診断を更新して公開前チェックリストを確認してください。",
  "Create a new broadcast for the next stream.": "次の配信に向けて、新しい配信枠を作成してください。",
  "Stop the local stream before completing the YouTube broadcast.":
    "YouTube の配信枠を終了する前に、ローカルの配信を停止してください。",
  "Refresh YouTube status before completing the broadcast.": "配信枠を終了する前に、YouTube の状態を更新してください。",
  "Resolve blocked YouTube lifecycle checks before continuing.":
    "続ける前に、止まっている YouTube の状態切り替えのチェックを解消してください。",
  "Review YouTube lifecycle warnings before continuing.": "続ける前に、YouTube の状態切り替えの警告を確認してください。"
};

const localizePublishingRecommendation = (text: string): string => {
  const known = lookup(publishingRecommendationJa, text);
  if (known) {
    return known;
  }
  const within = execUpstream(/^Refresh YouTube status within (\d+) minutes of changing broadcast lifecycle state\.$/, text);
  if (within) {
    return `配信枠の状態を切り替える前の ${within[1]} 分以内に、YouTube の状態を更新してください。`;
  }
  const proceed = /^Proceed with (Test|Live|Complete) when the operator is ready\.$/.exec(text);
  if (proceed) {
    return `準備ができたら「${transitionLabelJa(proceed[1] ?? "")}」へ進めてください。`;
  }
  return localizePreflightRecommendationText(text);
};

export const localizePlatformPublishingPreflightIssue = (
  issue: PlatformPublishingPreflightIssue
): PlatformPublishingPreflightIssue => ({
  ...issue,
  label: localizePreflightLabel(issue.label),
  message: redactDisplayText(publishingMessageByCode(issue)),
  recommendation: redactDisplayText(localizePublishingRecommendation(issue.recommendation))
});

/**
 * 不変条件: summary は platformPublishingPreflight.ts の createSummary が作る文と完全一致したときだけ訳す。
 * それ以外は原文をそのまま返す。
 */
const localizePublishingSummary = (report: PlatformPublishingPreflightReport): string => {
  const { summary } = report;
  const label = /^(Test|Live|Complete) transition /.exec(summary)?.[1];
  if (label === undefined) {
    return summary;
  }
  const labelJa = transitionLabelJa(label);
  const rest = summary.slice(`${label} transition `.length);
  if (rest === "is ready.") {
    return `${labelJa}への切り替えの準備ができています。`;
  }
  const blocks = rest.startsWith("blocked by ") ? upstreamCount(rest.slice("blocked by ".length), "issue", ".") : null;
  if (blocks !== null) {
    return `${labelJa}への切り替えは ${blocks} 件の問題で止まっています。`;
  }
  const warnings = rest.startsWith("has ") ? upstreamCount(rest.slice("has ".length), "warning", ".") : null;
  if (warnings !== null) {
    return `${labelJa}への切り替えに警告が ${warnings} 件あります。`;
  }
  return summary;
};

/**
 * 不変条件: primaryAction は platformPublishingPreflight.ts の createPrimaryAction と同じ導出のときだけ訳す。
 * 既定文・`Proceed with ${label} when the operator is ready.` と完全一致するか、
 * 状態に応じた先頭の要対応・警告の recommendation と一致する場合に限る。
 */
const localizePublishingPrimaryAction = (report: PlatformPublishingPreflightReport): string => {
  const { primaryAction } = report;
  if (
    primaryAction === "Resolve blocked YouTube lifecycle checks before continuing." ||
    primaryAction === "Review YouTube lifecycle warnings before continuing." ||
    /^Proceed with (Test|Live|Complete) when the operator is ready\.$/.test(primaryAction)
  ) {
    return localizePublishingRecommendation(primaryAction);
  }
  const first =
    report.status === "blocked" ? report.blocks[0] : report.status === "warning" ? report.warnings[0] : undefined;
  return first && first.recommendation === primaryAction ? localizePublishingRecommendation(primaryAction) : primaryAction;
};

export const localizePlatformPublishingPreflight = (
  report: PlatformPublishingPreflightReport
): PlatformPublishingPreflightReport => ({
  ...report,
  summary: redactDisplayText(localizePublishingSummary(report)),
  primaryAction: redactDisplayText(localizePublishingPrimaryAction(report)),
  blocks: report.blocks.map(localizePlatformPublishingPreflightIssue),
  warnings: report.warnings.map(localizePlatformPublishingPreflightIssue),
  issues: report.issues.map(localizePlatformPublishingPreflightIssue)
});

export const localizePlatformPublishingPreflightBlockMessage = (report: PlatformPublishingPreflightReport): string => {
  if (report.canProceed) {
    return "配信先の公開前チェックを通過しました。";
  }
  const visible = report.blocks.slice(0, 3).map((issue) => localizePlatformPublishingPreflightIssue(issue).message);
  const remaining = report.blocks.length - visible.length;
  const suffix = remaining > 0 ? `(ほか ${remaining} 件)` : "";
  return `配信先の公開前チェックで停止しました: ${visible.join(" / ")}${suffix}`;
};

// ---------------------------------------------------------------------------
// 画面表示用のエラー文
// ---------------------------------------------------------------------------

/** platformPublishingPreflight.ts のテンプレート文(コードごとの上流の形)。完全一致したときだけ訳す。 */
const publishingTemplateCodes: Array<[string, RegExp]> = [
  ["youtube-transition-privacy-mismatch", /^YouTube broadcast privacy is (.+), but the app is configured for (.+)\.$/],
  ["youtube-transition-bound-stream-mismatch", /^YouTube broadcast is bound to stream (.+), but the app stream key is for (.+)\.$/],
  ["youtube-transition-status-stale", /^YouTube broadcast and ingest status are (\d+) minutes old\.$/],
  ["youtube-transition-live-public-checklist-blocked", /^Public launch checklist still has (\d+) public visibility blockers?: /]
];

const codeForEnglish = (english: Record<string, string>, text: string): string | undefined =>
  Object.keys(english).find((code) => english[code] === text);

/**
 * 上流のブロック文(`; ` 区切り)の 1 項目は、コードを持たない英文だけが届く。
 * 既知の英文・テンプレートに一致したときだけ訳し、一致しない項目は原文のまま残す(秘匿化は呼び出し側)。
 */
const localizeBlockItemDetail = (item: string): string => {
  const readinessCode = codeForEnglish(fixedReadinessEnglish, item);
  if (readinessCode !== undefined) {
    return readinessMessageByCode(readinessCode, item) ?? item;
  }
  const preflightCode = codeForEnglish(preflightFixedEnglish, item);
  if (preflightCode !== undefined) {
    return localizePreflightMessage({ code: preflightCode, message: item });
  }
  const publishingCode =
    codeForEnglish(publishingFixedEnglish, item) ?? publishingTemplateCodes.find(([, pattern]) => pattern.test(item))?.[0];
  if (publishingCode !== undefined) {
    return publishingMessageByCode({ code: publishingCode, message: item });
  }
  const oauth = localizeOAuthHealthMessage(item);
  if (oauth) {
    return oauth;
  }
  return localizeChecklistDetail(item);
};

const localizeBlockItem = (item: string): { text: string; knownDetail: boolean } => {
  const labels: string[] = [];
  let offset = 0;
  // A real checklist item has one label. Bound nested prefixes in arbitrary error text.
  while (labels.length < 8) {
    const separator = item.indexOf(": ", offset);
    const label = separator > offset ? lookup(checklistLabelJa, item.slice(offset, separator)) : undefined;
    if (label === undefined) {
      break;
    }
    labels.push(label);
    offset = separator + 2;
  }
  const detail = item.slice(offset);
  const localized = localizeBlockItemDetail(detail);
  return { text: [...labels, localized].join(": "), knownDetail: localized !== detail };
};

const remainingBlockCountPattern = / \(\+(\d+) more\)$/;

/** 上流の `${items.join("; ")}${remaining > 0 ? \` (+${remaining} more)\` : ""}` を、既存の日本語ブロック文と同じ形に整える。 */
const localizeBlockList = (list: string): string => {
  const more = remainingBlockCountPattern.exec(list);
  const body = more ? list.slice(0, more.index) : list;
  const suffix = more ? `(ほか ${more[1]} 件)` : "";
  return `${body.split("; ").map((item) => localizeBlockItem(item).text).join(" / ")}${suffix}`;
};

/**
 * publicLaunchChecklist.ts のブロック文は `${details}. ${startLock.action}` で終わる。
 * 既知の推奨文か最後の項目を手掛かりに区切る。手前の項目に未知の詳細があっても個別に訳す。
 */
const localizeBlockDetails = (details: string, publicLock: boolean): string => {
  let lastLabel = 0;
  for (const label of Object.keys(checklistLabelJa)) {
    const separator = details.lastIndexOf(`; ${label}: `);
    if (separator >= 0) {
      lastLabel = Math.max(lastLabel, separator + 2);
    }
  }
  const structuralSeparator = /(?:\.| \(\+\d+ more\))\. /g;
  structuralSeparator.lastIndex = lastLabel;
  const structuralMatch = structuralSeparator.exec(details);
  const label = details.indexOf(": ", lastLabel);
  const hasChecklistLabel = label > lastLabel && lookup(checklistLabelJa, details.slice(lastLabel, label)) !== undefined;
  let boundary = structuralMatch && (publicLock || hasChecklistLabel) ? structuralSeparator.lastIndex - 2 : -1;
  let recommendation: string | undefined;
  let knownDetailBoundary = -1;
  let index = details.lastIndexOf(". ");
  // Bound whole-suffix checks so messages with many periods take linear time.
  for (let checked = 0; index >= lastLabel && checked < 8; checked += 1) {
    const list = details.slice(0, index);
    const action = details.slice(index + 2);
    const actionJa = localizePublishingRecommendation(action);
    if (actionJa !== action) {
      boundary = index;
      recommendation = actionJa;
      break;
    }
    const more = remainingBlockCountPattern.exec(list);
    const lastItem = list.lastIndexOf("; ");
    const item = localizeBlockItem(list.slice(lastItem < 0 ? 0 : lastItem + 2, more?.index));
    if (item.knownDetail && knownDetailBoundary < 0) {
      knownDetailBoundary = index;
    }
    index = index > 0 ? details.lastIndexOf(". ", index - 1) : -1;
  }
  if (recommendation === undefined && knownDetailBoundary >= 0) {
    boundary = knownDetailBoundary;
  }
  if (boundary < 0 && publicLock) {
    boundary = details.indexOf(". ", lastLabel);
  }
  if (boundary < 0) {
    return localizeBlockList(details);
  }
  const list = localizeBlockList(details.slice(0, boundary));
  const punctuation = /[.。！？!?)]$/.test(list) ? "" : ".";
  return `${list}${punctuation} ${recommendation ?? details.slice(boundary + 2)}`;
};

const blockPrefixJa: Array<[string, string]> = [
  ["Launch preflight blocked: ", "配信開始前チェックで停止しました"],
  ["Public launch lock blocked: ", "公開開始ロックで停止しました"],
  ["Platform publishing preflight blocked: ", "配信先の公開前チェックで停止しました"],
  ["Selected stream quality is not supported by this device: ", "選択した画質はこの端末では使えません"],
  ["Device encoder check failed: ", "端末のエンコーダー確認に失敗しました"]
];

/** 状態メッセージの本体(操作名の接頭辞を除いた部分)。既知の上流の形に一致しなければ null。 */
const localizeStatusBody = (body: string): string | null => {
  for (const [prefix, headJa] of blockPrefixJa) {
    if (body.startsWith(prefix)) {
      const details = body.slice(prefix.length);
      const localized = prefix.endsWith("blocked: ") ? localizeBlockDetails(details, prefix === "Public launch lock blocked: ") : details;
      return withDetail(headJa, localized);
    }
  }
  const cancelled = /^(.+) launch confirmation was cancelled by the operator\.([\s\S]*)$/.exec(body);
  if (cancelled) {
    return `${cancelled[1]} の公開開始の確認をキャンセルしました。${cancelled[2] ?? ""}`;
  }
  return null;
};

const operationPendingJa: Record<string, string> = {
  "Starting stream": "配信を開始しています",
  "Stopping stream": "配信を停止しています",
  "Reconnecting stream": "再接続しています"
};

const operationActionJa: Record<string, string> = {
  Start: "配信開始",
  Stop: "配信停止",
  Reconnect: "再接続"
};

/**
 * 画面に出す状態メッセージ(`operationStatus.message` / `platformPublishingStatus`)を描画時に日本語化する。
 * state・セッション記録・サポートバンドルは英語のまま残し、この関数は表示の直前にだけ使う。
 * - `Start failed: ...` などの操作失敗は接頭辞を訳し、ブロック理由は既知の英文だけ訳して残りは原文を添える。
 * - 未知の文言は原文のまま返す。どの経路でも出力は秘匿化する。
 */
export const localizeDisplayStatusMessage = (text: string): string => {
  const source = redactDisplayText(text);
  const pending = lookup(operationPendingJa, source);
  if (pending !== undefined) {
    return pending;
  }
  const failed = /^([^:\n]+?) failed: ([\s\S]*)$/.exec(source);
  if (failed) {
    const label = failed[1] ?? "";
    const body = failed[2] ?? "";
    const actionJa = lookup(operationActionJa, label);
    const bodyJa = localizeStatusBody(body);
    if (actionJa !== undefined) {
      return redactDisplayText(withDetail(`${actionJa}に失敗しました`, bodyJa ?? body));
    }
    if (bodyJa !== null) {
      return redactDisplayText(withDetail(`${label} に失敗しました`, bodyJa));
    }
  }
  return redactDisplayText(localizeStatusBody(source) ?? source);
};
