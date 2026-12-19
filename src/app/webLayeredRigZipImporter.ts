import {
  computeLayeredRigPackageHash, crc32, LAYERED_RIG_PACKAGE_FILE_NAMES as names,
  type LayeredRigPackageFile
} from "../domain/layeredRigPackageWriter";
import { inspectLayeredRigPackage, LayeredRigContractError, restoreLayeredRigStill } from "./webLayeredRigPreviewAsset";

const retry = "Studio から保存した ZIP を選び直してください。";
const messages = {
  invalid: "ZIP を読み込めません。",
  crc: "ZIP 内のファイルが破損しています。",
  size: "ZIP は 16 MiB 以下にしてください。",
  count: "ZIP 内のファイル数が上限（21件）を超えています。",
  budget: "ZIP 内のデータが上限を超えています。",
  path: "ZIP 内のファイル構成が正しくありません。",
  zip64: "ZIP64 形式は読み込めません。",
  split: "分割 ZIP は読み込めません。",
  encryption: "暗号化 ZIP は読み込めません。",
  compression: "この ZIP の圧縮方式に対応していません。",
  format: "この ZIP の保存形式に対応していません。",
  missing: "v1 パッケージに必要なデータがそろっていません。",
  version: "v1 以外のパッケージには対応していません。",
  contract: "v1 パッケージの形状または画像データが正しくありません。",
  digest: "ZIP 内のパッケージ識別子が内容と一致しません。",
  crypto: "パッケージを検証できません。HTTPS または localhost で Studio を開いてください。",
  preview: "パーツ画像からプレビューを作成できませんでした。"
};
type Reason = keyof typeof messages;
class ZipError extends Error {
  constructor(readonly code: Reason) {
    super(messages[code] + (code === "crypto" || code === "size" ? "" : retry));
  }
}
export const getLayeredRigZipImportErrorMessage = (error: unknown) =>
  error instanceof ZipError ? error.message : messages.invalid + retry;

const limits = { size: 16 * 1024 ** 2, count: names.length, json: 262144, png: 524288, textures: 2097152, total: 2359296 };
export function checkZipBudget(key: keyof typeof limits, value: number) {
  if (value > limits[key]) throw new ZipError(key === "size" || key === "count" ? key : "budget");
}

function checkFormat(flags: number, method: number) {
  if (flags & 0x2041) throw new ZipError("encryption");
  if (method !== 0 && method !== 8) throw new ZipError("compression");
  if (flags & ~(method === 8 ? 0x806 : 0x800)) throw new ZipError("format");
}

async function inflateRaw(compressed: Uint8Array<ArrayBuffer>, size: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (typeof DecompressionStream !== "function") throw new ZipError("compression");
  let decoder: DecompressionStream;
  try {
    decoder = new DecompressionStream("deflate-raw");
  } catch {
    throw new ZipError("compression");
  }

  const bytes = new Uint8Array(size);
  let inputOffset = 0;
  // Limit each write because the decoder may expand a whole input chunk before yielding output.
  const input = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      const end = Math.min(inputOffset + 1024, compressed.length);
      if (end > inputOffset) controller.enqueue(compressed.subarray(inputOffset, end));
      inputOffset = end;
      if (end === compressed.length) controller.close();
    }
  });
  const reader = input.pipeThrough(decoder, { signal }).getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    let written = 0;
    for (;;) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      if (value.byteLength > size - written) throw new ZipError("invalid");
      bytes.set(value, written);
      written += value.byteLength;
    }
    if (written !== size) throw new ZipError("invalid");
    return bytes;
  } catch (error) {
    if (!signal?.aborted) cancel();
    throw error;
  } finally {
    signal?.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

const yieldIntervalMs = 16;

function yieldToEventLoop(): Promise<void> {
  if (typeof MessageChannel !== "function") return new Promise(resolve => setTimeout(resolve, 0));
  // Posted messages avoid the background-tab timer clamp.
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      port2.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

async function unpack(zip: Uint8Array<ArrayBuffer>, signal?: AbortSignal) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.length);
  const u16 = (i: number) => view.getUint16(i, true);
  const u32 = (i: number) => view.getUint32(i, true);
  // Yield at the first checkpoint so a queued cancellation can run before parsing records.
  let lastYield = -Infinity;
  const pause = () => {
    signal?.throwIfAborted();
    if (performance.now() - lastYield < yieldIntervalMs) return;
    return yieldToEventLoop().then(() => {
      signal?.throwIfAborted();
      lastYield = performance.now();
    });
  };
  const end = zip.length - 22;
  if (end < 0 || u32(end) !== 0x06054b50) {
    for (let i = end - 1; i >= Math.max(0, end - 65535); i--) {
      if (u32(i) === 0x06054b50 && u16(i + 20) === end - i) throw new ZipError("format");
    }
    throw new ZipError("invalid");
  }
  const count = u16(end + 10), start = u32(end + 16), length = u32(end + 12);
  if ([4, 6, 8, 10].some(i => u16(end + i) === 0xffff) || [start, length].includes(0xffffffff)
    || (end >= 20 && u32(end - 20) === 0x07064b50)
    || (start + length + 4 <= end && u32(start + length) === 0x06064b50)) throw new ZipError("zip64");
  if (u16(end + 4) || u16(end + 6)) throw new ZipError("split");
  if (u16(end + 20)) throw new ZipError("format");
  checkZipBudget("count", count);
  if (count < names.length) throw new ZipError("missing");
  if (u16(end + 8) !== count || start + length !== end) throw new ZipError("invalid");

  let cursor = start, root = "", textures = 0, total = 0;
  const records = new Map<string, { offset: number; data: number; stop: number; crc: number; method: number; size: number }>();
  for (let index = 0; index < count; index++) {
    const pending = pause();
    if (pending) await pending;
    const c = cursor;
    if (c + 46 > end || u32(c) !== 0x02014b50) throw new ZipError("invalid");
    // Local headers can be in a different order from the central directory.
    const offset = u32(c + 42), size = u32(c + 24), compressed = u32(c + 20);
    const n = u16(c + 28), flags = u16(c + 8), method = u16(c + 10), crc = u32(c + 16);
    if ([offset, size, compressed].includes(0xffffffff) || u16(c + 34) === 0xffff) throw new ZipError("zip64");
    if (u16(c + 34)) throw new ZipError("split");
    checkFormat(flags, method);
    const attr = u32(c + 38), kind = attr >>> 28;
    if ((attr & 0x458) || (kind !== 0 && kind !== 8)) throw new ZipError("path");
    cursor += 46 + n;
    if (cursor > end || offset + 30 > start || u32(offset) !== 0x04034b50) throw new ZipError("invalid");
    if (u16(c + 30) || u16(c + 32) || u16(offset + 28)) {
      if ((u16(c + 30) >= 4 && u16(cursor) === 1) ||
          (u16(offset + 28) >= 4 && u16(offset + 30 + u16(offset + 26)) === 1)) throw new ZipError("zip64");
      throw new ZipError("format");
    }
    checkFormat(u16(offset + 6), u16(offset + 8));
    if (u16(offset + 8) !== method) throw new ZipError("compression");
    if ([u32(offset + 18), u32(offset + 22)].includes(0xffffffff)) throw new ZipError("zip64");
    const data = offset + 30 + n, stop = data + compressed;
    if ((method === 0 && size !== compressed) || stop > start || u16(offset + 26) !== n || u16(offset + 6) !== flags ||
        u32(offset + 14) !== crc || u32(offset + 18) !== compressed || u32(offset + 22) !== size) throw new ZipError("invalid");
    const raw = zip.subarray(c + 46, cursor);
    if (n > 128 || raw.some((byte, i) => byte > 127 || byte !== zip[offset + 30 + i])) throw new ZipError("path");
    const path = String.fromCharCode(...raw);
    const folder = path.slice(0, 68), name = path.slice(69);
    if (!/^rig-[a-f0-9]{64}$/.test(folder) || path[68] !== "/" || (root && root !== folder)
        || !names.includes(name) || records.has(name)) throw new ZipError("path");
    root = folder;
    checkZipBudget(name === "rig.json" ? "json" : "png", size);
    if (name !== "rig.json") textures += size;
    total += size;
    checkZipBudget("textures", textures);
    checkZipBudget("total", total);
    records.set(name, { offset, data, stop, crc, method, size });
  }
  if (cursor !== end) throw new ZipError("invalid");
  // Require an exact partition: no prefix, hidden records, holes or overlapping entries.
  let position = 0;
  for (const record of [...records.values()].sort((a, b) => a.offset - b.offset)) {
    signal?.throwIfAborted();
    if (record.offset !== position) throw new ZipError("invalid");
    position = record.stop;
  }
  if (position !== start) throw new ZipError("invalid");
  const files: LayeredRigPackageFile[] = [];
  for (const name of names) {
    const pending = pause();
    if (pending) await pending;
    const { data, stop, crc, method, size } = records.get(name)!;
    const payload = zip.subarray(data, stop);
    const bytes = method === 8 ? await inflateRaw(payload, size, signal) : payload;
    if (crc32(bytes) !== crc) throw new ZipError("crc");
    files.push({ name, bytes });
  }
  return { files, root };
}

export async function importLayeredRigZipFile(file: File, signal?: AbortSignal) {
  let phase: Reason = "invalid";
  try {
    signal?.throwIfAborted();
    checkZipBudget("size", file.size);
    const zip = new Uint8Array(await file.arrayBuffer());
    signal?.throwIfAborted();
    checkZipBudget("size", zip.length);
    if (zip.length !== file.size) throw new ZipError("invalid");
    const { files, root } = await unpack(zip, signal);
    signal?.throwIfAborted();
    phase = "contract";
    const { model, summary } = inspectLayeredRigPackage(files);
    phase = "crypto";
    const packageHash = await computeLayeredRigPackageHash(files);
    signal?.throwIfAborted();
    const packageId = `rig-${packageHash}`;
    if (root !== packageId) throw new ZipError("digest");
    phase = "preview";
    const previewUri = await restoreLayeredRigStill(model, files, signal);
    signal?.throwIfAborted();
    return { packageHash, packageId, files, model, summary, previewUri, zip };
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof ZipError) throw error;
    if (error instanceof LayeredRigContractError) {
      if (error.code === "E_SCHEMA_VERSION") throw new ZipError("version");
      if (error.code.startsWith("E_SCHEMA_MISSING") || error.code.startsWith("E_FS_MISSING")) throw new ZipError("missing");
    }
    throw new ZipError(phase);
  }
}
