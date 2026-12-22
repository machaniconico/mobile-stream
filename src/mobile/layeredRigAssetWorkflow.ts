import { LAYERED_RIG_PACKAGE_ID_PATTERN, collectLayeredRigPackageIds } from "../domain/layeredRigSource";
import type { LayeredRigSource, SceneDocument } from "../domain/scene";
import type { PreparedLayeredRigPackage } from "./layeredRigPackageStore";

// Pure layered-rig import workflow (PR 6 SPEC §5.2). This module must not import react-native:
// the screen injects the native calls and the scene accessors through LayeredRigImportDeps.

export type LayeredRigAssetWorkflowStatus = "applied" | "invalid-package" | "stale";

const CONTENT_PACKAGE_ID_PATTERN = /^rig-[0-9a-f]{64}$/;
const CONTENT_PACKAGE_HASH_PATTERN = /^[0-9a-f]{64}$/;
const DETAIL_CODE_PATTERN = /^E_[A-Z0-9_]{1,60}$/;
const REJECT_CODE_PATTERN = /^[a-z0-9_]{1,64}$/;
const UNKNOWN_CODE = "E_RIG_UNKNOWN";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const normalizePreparedLayeredRigPackage = (value: unknown): PreparedLayeredRigPackage | null => {
  if (!isRecord(value)) {
    return null;
  }
  const { packageId, packageHash } = value;
  if (
    typeof packageId !== "string" ||
    typeof packageHash !== "string" ||
    !CONTENT_PACKAGE_ID_PATTERN.test(packageId) ||
    !CONTENT_PACKAGE_HASH_PATTERN.test(packageHash) ||
    packageId !== `rig-${packageHash}`
  ) {
    return null;
  }
  return { packageId, packageHash };
};

const findCurrentRig = (
  scene: SceneDocument,
  sourceId: string,
  expectedSceneId: string,
  expectedPackageId: string
): LayeredRigSource | null => {
  if (scene.id !== expectedSceneId) {
    return null;
  }
  const source = scene.sources.find((entry) => entry.id === sourceId);
  if (!source || source.kind !== "layered-rig" || source.packageId !== expectedPackageId) {
    return null;
  }
  return source;
};

const replaceRigPackage = (scene: SceneDocument, sourceId: string, packageId: string, packageHash: string): SceneDocument => ({
  ...scene,
  sources: scene.sources.map((entry) =>
    entry.id === sourceId && entry.kind === "layered-rig" ? { ...entry, packageId, packageHash } : entry
  )
});

export const applyPreparedLayeredRigPackageIfCurrent = (
  scene: SceneDocument,
  sourceId: string,
  expectedSceneId: string,
  expectedPackageId: string,
  prepared: unknown
): { scene: SceneDocument; status: LayeredRigAssetWorkflowStatus } => {
  const normalized = normalizePreparedLayeredRigPackage(prepared);
  if (!normalized) {
    return { scene, status: "invalid-package" };
  }
  if (!findCurrentRig(scene, sourceId, expectedSceneId, expectedPackageId)) {
    return { scene, status: "stale" };
  }
  return { scene: replaceRigPackage(scene, sourceId, normalized.packageId, normalized.packageHash), status: "applied" };
};

export const clearLayeredRigPackageIfCurrent = (
  scene: SceneDocument,
  sourceId: string,
  expectedSceneId: string,
  expectedPackageId: string
): { scene: SceneDocument; status: "applied" | "stale" } => {
  if (!findCurrentRig(scene, sourceId, expectedSceneId, expectedPackageId)) {
    return { scene, status: "stale" };
  }
  return { scene: replaceRigPackage(scene, sourceId, "", ""), status: "applied" };
};

const withReplacementScene = (scenes: readonly SceneDocument[], replacementScene?: SceneDocument): SceneDocument[] => {
  if (!replacementScene) {
    return [...scenes];
  }
  let replaced = false;
  const next = scenes.map((scene) => {
    if (scene.id === replacementScene.id) {
      replaced = true;
      return replacementScene;
    }
    return scene;
  });
  if (!replaced) {
    next.push(replacementScene);
  }
  return next;
};

export const collectLayeredRigRetainPackageIds = (scenes: readonly SceneDocument[], replacementScene?: SceneDocument): string[] => {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const scene of withReplacementScene(scenes, replacementScene)) {
    for (const id of collectLayeredRigPackageIds(scene)) {
      if (!LAYERED_RIG_PACKAGE_ID_PATTERN.test(id) || seen.has(id)) {
        continue;
      }
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
};

export const isLayeredRigPackageReferenced = (
  scenes: readonly SceneDocument[],
  packageId: string,
  replacementScene?: SceneDocument
): boolean => {
  if (packageId === "") {
    return false;
  }
  return withReplacementScene(scenes, replacementScene).some((scene) =>
    (scene.sources ?? []).some((source) => source.kind === "layered-rig" && source.packageId === packageId)
  );
};

// ---- error description ------------------------------------------------------------------------

export type LayeredRigImportErrorKind =
  | "feature-disabled"
  | "unavailable"
  | "picker-busy"
  | "picker-unavailable"
  | "source-untrusted"
  | "package-structure"
  | "package-too-large"
  | "package-content"
  | "source-changed"
  | "source-inside-storage"
  | "storage-unavailable"
  | "storage-quota"
  | "cancelled"
  | "io"
  | "invalid-result"
  | "stale"
  | "unknown";

export type LayeredRigImportRecovery = "retry" | "pick-another" | "free-slots" | "none";

export interface LayeredRigImportError {
  kind: LayeredRigImportErrorKind | LayeredRigGenerationErrorKind;
  code: string;
  message: string;
  recovery: LayeredRigImportRecovery;
}

const ERROR_COPY: Record<LayeredRigImportErrorKind, { message: string; recovery: LayeredRigImportRecovery }> = {
  "feature-disabled": {
    message: "このビルドでは Layered Rig を利用できません。Layered Rig を有効にしたビルドで開いてください。",
    recovery: "none"
  },
  unavailable: {
    message: "このアプリには Layered Rig の取り込み機能がありません。アプリを最新版に更新してください。",
    recovery: "none"
  },
  "picker-busy": {
    message: "別のファイル選択画面が開いています。それを閉じてから、もう一度取り込んでください。",
    recovery: "retry"
  },
  "picker-unavailable": {
    message: "フォルダ選択画面を開けませんでした。アプリを前面に表示してから、もう一度取り込んでください。",
    recovery: "retry"
  },
  "source-untrusted": {
    message: "このフォルダはアプリから読み取れません。フォルダ選択画面からパッケージのフォルダを選び直してください。",
    recovery: "pick-another"
  },
  "package-structure": {
    message:
      "フォルダの中身が Layered Rig パッケージの形式と一致しません。rig.json と 20 枚の PNG だけが入ったフォルダを選んでください。",
    recovery: "pick-another"
  },
  "package-too-large": {
    message:
      "パッケージのファイルサイズが上限を超えています。rig.json は 256 KiB、PNG は 1 枚 512 KiB・合計 2 MiB 以内で書き出し直してください。",
    recovery: "pick-another"
  },
  "package-content": {
    message:
      "rig.json または PNG の内容が Layered Rig v1 の仕様に合っていません。変換ツールで書き出し直してから取り込んでください。",
    recovery: "pick-another"
  },
  "source-changed": {
    message: "取り込み中にフォルダの内容が変わりました。書き込みや同期が終わってから、もう一度取り込んでください。",
    recovery: "retry"
  },
  "source-inside-storage": {
    message: "アプリの保存領域内のフォルダは取り込み元に指定できません。元のパッケージフォルダを選んでください。",
    recovery: "pick-another"
  },
  "storage-unavailable": {
    message: "アプリの保存領域を利用できません。アプリを再起動してから、もう一度取り込んでください。",
    recovery: "retry"
  },
  "storage-quota": {
    message: "保存できるパッケージは 16 個までです。使っていない Layered Rig ソースを削除してから、もう一度取り込んでください。",
    recovery: "free-slots"
  },
  cancelled: {
    message: "取り込みを中断しました。必要であれば、もう一度取り込んでください。",
    recovery: "retry"
  },
  io: {
    message: "パッケージを保存できませんでした。端末の空き容量を確認してから、もう一度取り込んでください。",
    recovery: "retry"
  },
  "invalid-result": {
    message: "取り込み結果を確認できませんでした。もう一度取り込んでください。繰り返す場合はアプリを再起動してください。",
    recovery: "retry"
  },
  stale: {
    message: "取り込み中にシーンまたはソースが変更されたため、結果を反映しませんでした。対象のソースを選び直して、もう一度取り込んでください。",
    recovery: "retry"
  },
  unknown: {
    message: "取り込みに失敗しました。もう一度取り込んでください。繰り返す場合は表示されたコードを控えてください。",
    recovery: "retry"
  }
};

const STAGING_DETAIL_KINDS: Readonly<Record<string, LayeredRigImportErrorKind>> = {
  E_RIG_STAGE_QUOTA: "storage-quota",
  E_RIG_STAGE_CANCELLED: "cancelled",
  E_RIG_STAGE_SOURCE_CHANGED: "source-changed",
  E_RIG_STAGE_SOURCE_INVALID: "source-inside-storage",
  E_RIG_STAGE_ROOT_INVALID: "storage-unavailable",
  E_RIG_STAGE_IO: "io"
};

const SIZE_DETAIL_CODES: ReadonlySet<string> = new Set(["E_JSON_TOO_LARGE", "E_PNG_TOO_LARGE", "E_PNG_TOTAL_TOO_LARGE"]);

const PACKAGE_INVALID_CODE = "layered_rig_package_invalid";

const REJECT_CODE_KINDS: Readonly<Record<string, LayeredRigImportErrorKind>> = {
  layered_rig_feature_disabled: "feature-disabled",
  layered_rig_source_untrusted: "source-untrusted",
  layered_rig_storage_unavailable: "storage-unavailable",
  layered_rig_storage_quota: "storage-quota",
  [PACKAGE_INVALID_CODE]: "package-content",
  layered_rig_import_failed: "io",
  layered_rig_import_cancelled: "cancelled",
  scene_store_invalidated: "cancelled",
  scene_asset_picker_busy: "picker-busy",
  scene_asset_picker_unavailable: "picker-unavailable",
  layered_rig_import_unavailable: "unavailable",
  layered_rig_result_invalid: "invalid-result"
};

const ownString = (record: Record<string, unknown>, key: string): string | null => {
  const value = record[key];
  return typeof value === "string" ? value : null;
};

const classify = (detail: string | null, rejectCode: string | null): LayeredRigImportErrorKind => {
  if (detail !== null) {
    const staging = Object.prototype.hasOwnProperty.call(STAGING_DETAIL_KINDS, detail) ? STAGING_DETAIL_KINDS[detail] : undefined;
    if (staging) {
      return staging;
    }
    if (SIZE_DETAIL_CODES.has(detail)) {
      return "package-too-large";
    }
    if (detail.startsWith("E_FS_")) {
      return "package-structure";
    }
    if (rejectCode === PACKAGE_INVALID_CODE) {
      return "package-content";
    }
  }
  if (rejectCode !== null && Object.prototype.hasOwnProperty.call(REJECT_CODE_KINDS, rejectCode)) {
    return REJECT_CODE_KINDS[rejectCode] ?? "unknown";
  }
  return "unknown";
};

export const createLayeredRigImportError = (kind: LayeredRigImportErrorKind, code: string = UNKNOWN_CODE): LayeredRigImportError => {
  const copy = ERROR_COPY[kind];
  return { kind, code, message: copy.message, recovery: copy.recovery };
};

export const describeLayeredRigImportError = (error: unknown): LayeredRigImportError => {
  let detail: string | null = null;
  let rejectCode: string | null = null;
  if (typeof error === "object" && error !== null) {
    const record = error as Record<string, unknown>;
    const message = ownString(record, "message");
    if (message !== null && DETAIL_CODE_PATTERN.test(message)) {
      detail = message;
    }
    const code = ownString(record, "code");
    if (code !== null && REJECT_CODE_PATTERN.test(code)) {
      rejectCode = code;
    }
  }
  return createLayeredRigImportError(classify(detail, rejectCode), detail ?? rejectCode ?? UNKNOWN_CODE);
};

const GENERATION_ERRORS = {
  E_MANUAL_ANCHORS_INVALID: ["manual-anchors-invalid", "目・口・首の位置と並び順を確認してください。"],
  E_IMAGE_FORMAT: ["image-format", "PNG または JPEG のイラストを選んでください。"],
  E_IMAGE_TOO_LARGE: ["image-too-large", "イラストが大きすぎます。解像度またはファイルサイズを下げてください。"],
  E_IMAGE_DECODE_FAILED: ["image-decode", "イラストを読み込めませんでした。別のイラストを選んでください。"],
  E_IMAGE_SYNTHESIS_FAILED: ["generation-failed", "Layered Rig を作成できませんでした。別のイラストを選んでください。"],
  E_RIG_GENERATION_REVIEW: ["generation-review", "イラストの一部を確認できませんでした。顔のパーツがはっきり見える別のイラストを選んでください。"],
  E_RIG_GENERATION_BLOCKED: ["generation-blocked", "このイラストから Layered Rig を作成できません。正面を向いた別のイラストを選んでください。"],
  E_RIG_GENERATED_ZIP_TOO_LARGE: ["generated-zip-too-large", "作成したパッケージが 2.5 MiB の上限を超えています。別のイラストを選んでください。"]
} as const;

type GenerationErrorCode = keyof typeof GENERATION_ERRORS;
type LayeredRigGenerationErrorKind = typeof GENERATION_ERRORS[GenerationErrorCode][0];

export const layeredRigGenerationError = (code: GenerationErrorCode): Error => new Error(code);

const MAX_ILLUSTRATION_EDGE = 768;
const MAX_ILLUSTRATION_BASE64 = 3_145_728;
const MAX_GENERATED_ZIP_BYTES = 2.5 * 1024 * 1024;
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export interface LayeredRigIllustration {
  width: number;
  height: number;
  rgbaBase64: string;
}

export const validateLayeredRigIllustration = (value: unknown): LayeredRigIllustration => {
  if (!isRecord(value)) throw layeredRigGenerationError("E_IMAGE_DECODE_FAILED");
  const { width, height, rgbaBase64 } = value;
  if (typeof width !== "number" || typeof height !== "number" ||
      !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      typeof rgbaBase64 !== "string") {
    throw layeredRigGenerationError("E_IMAGE_DECODE_FAILED");
  }
  if (width > MAX_ILLUSTRATION_EDGE || height > MAX_ILLUSTRATION_EDGE || rgbaBase64.length > MAX_ILLUSTRATION_BASE64) {
    throw layeredRigGenerationError("E_IMAGE_TOO_LARGE");
  }
  const bytes = width * height * 4;
  const padding = (3 - bytes % 3) % 3;
  const dataEnd = rgbaBase64.length - padding;
  if (rgbaBase64.length !== Math.ceil(bytes / 3) * 4 || rgbaBase64.slice(dataEnd) !== "=".repeat(padding) ||
      /[^A-Za-z0-9+/]/.test(rgbaBase64.slice(0, dataEnd)) ||
      (padding > 0 && BASE64_ALPHABET.indexOf(rgbaBase64[dataEnd - 1]) % (padding === 1 ? 4 : 16) !== 0)) {
    throw layeredRigGenerationError("E_IMAGE_DECODE_FAILED");
  }
  return { width, height, rgbaBase64 };
};

export const validateGeneratedLayeredRigZip = (zipBytes: Uint8Array): void => {
  if (!(zipBytes instanceof Uint8Array) || zipBytes.length === 0) throw layeredRigGenerationError("E_IMAGE_SYNTHESIS_FAILED");
  if (zipBytes.length > MAX_GENERATED_ZIP_BYTES) throw layeredRigGenerationError("E_RIG_GENERATED_ZIP_TOO_LARGE");
};

export const invalidLayeredRigResult = (): Error => Object.assign(new Error("layered_rig_result_invalid"), {
  code: "layered_rig_result_invalid"
});

const GENERATION_NATIVE_CODES = new Set([
  "layered_rig_feature_disabled", "layered_rig_import_unavailable", "layered_rig_result_invalid",
  "scene_asset_picker_busy", "scene_asset_picker_unavailable", "layered_rig_storage_unavailable",
  "layered_rig_storage_quota", "layered_rig_import_failed", "layered_rig_import_cancelled", "scene_store_invalidated"
]);

export const describeLayeredRigGenerationError = (error: unknown): LayeredRigImportError => {
  const detail = isRecord(error) ? ownString(error, "message") : null;
  const code = isRecord(error) ? ownString(error, "code") : null;
  for (const candidate of [code, detail]) {
    if (candidate && Object.prototype.hasOwnProperty.call(GENERATION_ERRORS, candidate)) {
      const [kind, message] = GENERATION_ERRORS[candidate as GenerationErrorCode];
      return { kind, code: candidate, message, recovery: kind === "manual-anchors-invalid" ? "retry" : "pick-another" };
    }
  }
  if (detail && Object.prototype.hasOwnProperty.call(STAGING_DETAIL_KINDS, detail)) {
    return createLayeredRigImportError(STAGING_DETAIL_KINDS[detail]!, detail);
  }
  if (code && GENERATION_NATIVE_CODES.has(code)) {
    const classified = createLayeredRigImportError(classify(null, code), code);
    if (classified.kind === "picker-unavailable") {
      return { ...classified, message: "イラストの選択画面を開けませんでした。アプリを前面に表示してから、もう一度お試しください。" };
    }
    return classified;
  }
  return createLayeredRigImportError("unknown");
};

// ---- import and removal runs ------------------------------------------------------------------

export interface LayeredRigPublicationDeps {
  discard(packageId: string): Promise<boolean>;
  currentScene(): SceneDocument;
  currentScenes(): readonly SceneDocument[];
  isCurrent(generation: number): boolean;
  publish(generation: number, scene: SceneDocument): boolean;
  canDiscard(): boolean;
}

export interface LayeredRigImportDeps extends LayeredRigPublicationDeps {
  pick(retainPackageIds: string[]): Promise<unknown>;
}

export interface LayeredRigImportRequest {
  generation: number;
  sceneId: string;
  sourceId: string;
  expectedPackageId: string;
}

export type LayeredRigImportOutcome =
  | { status: "applied"; packageId: string; packageHash: string; scene: SceneDocument }
  | { status: "cancelled" }
  | { status: "superseded" }
  | { status: "stale" }
  | { status: "failed"; error: LayeredRigImportError };

type DiscardDeps = Pick<LayeredRigImportDeps, "discard" | "currentScenes" | "canDiscard">;

// Fire-and-forget discard of the package a source no longer uses. Only the replaced (old) id is
// ever discarded; the newly staged id is content-addressed and may be shared by a later import.
const discardReplacedPackage = (deps: DiscardDeps, previousPackageId: string, nextPackageId: string, published: SceneDocument) => {
  if (previousPackageId === "" || previousPackageId === nextPackageId || !deps.canDiscard()) {
    return;
  }
  if (isLayeredRigPackageReferenced(deps.currentScenes(), previousPackageId, published)) {
    return;
  }
  try {
    void Promise.resolve(deps.discard(previousPackageId)).catch(() => undefined);
  } catch {
    // A synchronous throw from discard is ignored like a rejection: the package is pruned later.
  }
};

export const checkLayeredRigOperation = (
  deps: Pick<LayeredRigPublicationDeps, "isCurrent">,
  request: LayeredRigImportRequest,
  scene: SceneDocument
): { status: "superseded" | "stale" } | null => {
  if (!deps.isCurrent(request.generation)) return { status: "superseded" };
  if (!findCurrentRig(scene, request.sourceId, request.sceneId, request.expectedPackageId)) return { status: "stale" };
  return null;
};

export const publishPreparedLayeredRigPackage = (
  deps: LayeredRigPublicationDeps,
  request: LayeredRigImportRequest,
  prepared: PreparedLayeredRigPackage
): LayeredRigImportOutcome => {
  const scene = deps.currentScene();
  const interruption = checkLayeredRigOperation(deps, request, scene);
  if (interruption) return interruption;
  const published = replaceRigPackage(scene, request.sourceId, prepared.packageId, prepared.packageHash);
  if (!deps.publish(request.generation, published)) return { status: "superseded" };
  discardReplacedPackage(deps, request.expectedPackageId, prepared.packageId, published);
  return { status: "applied", ...prepared, scene: published };
};

export const runLayeredRigImport = async (
  deps: LayeredRigImportDeps,
  request: LayeredRigImportRequest
): Promise<LayeredRigImportOutcome> => {
  const retain = collectLayeredRigRetainPackageIds(deps.currentScenes(), deps.currentScene());
  let result: unknown;
  try {
    result = await deps.pick(retain);
  } catch (error) {
    if (!deps.isCurrent(request.generation)) {
      return { status: "superseded" };
    }
    return { status: "failed", error: describeLayeredRigImportError(error) };
  }
  if (!deps.isCurrent(request.generation)) {
    return { status: "superseded" };
  }
  if (result === null || result === undefined) {
    return { status: "cancelled" };
  }
  const prepared = normalizePreparedLayeredRigPackage(result);
  if (!prepared) {
    return { status: "failed", error: createLayeredRigImportError("invalid-result", "layered_rig_result_invalid") };
  }
  return publishPreparedLayeredRigPackage(deps, request, prepared);
};

export const runLayeredRigPackageRemoval = (
  deps: Pick<LayeredRigImportDeps, "discard" | "currentScene" | "currentScenes" | "isCurrent" | "publish" | "canDiscard">,
  request: LayeredRigImportRequest
): { status: "removed" | "stale" | "superseded" } => {
  const cleared = clearLayeredRigPackageIfCurrent(deps.currentScene(), request.sourceId, request.sceneId, request.expectedPackageId);
  if (cleared.status === "stale") {
    return { status: "stale" };
  }
  if (!deps.publish(request.generation, cleared.scene)) {
    return { status: "superseded" };
  }
  discardReplacedPackage(deps, request.expectedPackageId, "", cleared.scene);
  return { status: "removed" };
};
