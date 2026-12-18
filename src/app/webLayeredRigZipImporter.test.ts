import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { portrait } from "../domain/singleImageLayeredRigFixture";
import { generateLayeredRigFromSingleImage } from "../domain/singleImageLayeredRigGenerator";
import { createLayeredRigPackageZip, LAYERED_RIG_PACKAGE_FILE_NAMES, type LayeredRigPackageFile } from "../domain/layeredRigPackageWriter";
import { importLayeredRigZipFile, checkZipBudget } from "./webLayeredRigZipImporter";

let zip: Uint8Array<ArrayBuffer>, files: LayeredRigPackageFile[], hash: string;
const close = vi.fn(), drawImage = vi.fn();
const read = (bytes = zip, signal?: AbortSignal) => importLayeredRigZipFile(new File([bytes], "renamed.bin"), signal);
beforeAll(async () => {
  const result = await generateLayeredRigFromSingleImage(portrait().image);
  if (!result.ok) throw new Error(result.reasonCodes.join());
  files = result.files;
  hash = result.packageId;
  zip = await result.createZip();
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("createImageBitmap", vi.fn(async (blob: Blob) => {
    const view = new DataView(await blob.arrayBuffer());
    return { width: view.getUint32(16), height: view.getUint32(20), close };
  }));
  vi.stubGlobal("document", { createElement: () => ({
    getContext: () => ({ drawImage }), toDataURL: () => "data:image/png;base64,preview"
  }) });
});
afterEach(() => vi.unstubAllGlobals());

it("round trips the writer bytes and composites all parts in draw order", async () => {
  const result = await read();
  expect(result.packageHash).toBe(hash);
  expect(result.packageId).toBe(`rig-${hash}`);
  expect(result.files.map(f => f.name)).toEqual(LAYERED_RIG_PACKAGE_FILE_NAMES);
  expect(Buffer.from(result.zip).equals(zip)).toBe(true);
  expect(Buffer.from(await createLayeredRigPackageZip(result.files)).equals(zip)).toBe(true);
  expect(result.summary.parts).toHaveLength(20);
  expect(drawImage.mock.calls.map(call => call.slice(1))).toEqual(result.model.drawOrder.map(id => {
    const { x, y } = result.model.layers.find(layer => layer.id === id)!.rect;
    return [x, y];
  }));
  expect(close).toHaveBeenCalledTimes(20);
});

it("yields through MessageChannel initially and after the time budget expires", async () => {
  const postMessage = vi.spyOn(MessagePort.prototype, "postMessage");
  const now = vi.spyOn(performance, "now").mockReturnValue(16);
  try {
    now.mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValueOnce(15);
    await expect(read()).resolves.toMatchObject({ packageHash: hash });
    expect(postMessage).toHaveBeenCalledTimes(2);
  } finally {
    now.mockRestore();
    postMessage.mockRestore();
  }
});

it.each(["MessageChannel", "timer"] as const)("observes cancellation at the first %s yield", async scheduler => {
  const controller = new AbortController();
  const file = new File([zip], "rig.zip");
  if (scheduler === "timer") {
    vi.stubGlobal("MessageChannel", undefined);
    vi.spyOn(file, "arrayBuffer").mockImplementation(async () => {
      setTimeout(() => controller.abort(), 0);
      return zip.buffer;
    });
  }
  const originalPost = MessagePort.prototype.postMessage;
  const postMessage = vi.spyOn(MessagePort.prototype, "postMessage");
  if (scheduler === "MessageChannel") {
    postMessage.mockImplementationOnce(function (this: MessagePort, message) {
      queueMicrotask(() => controller.abort());
      originalPost.call(this, message);
    });
  }
  try {
    await expect(importLayeredRigZipFile(file, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(createImageBitmap).not.toHaveBeenCalled();
  } finally {
    postMessage.mockRestore();
  }
});

it.each([
  ["size", 16777216], ["json", 262144], ["png", 524288], ["textures", 2097152], ["total", 2359296], ["count", 21]
] as const)("checks inclusive %s limit", (key, limit) => {
  for (const n of [limit - 1, limit]) expect(() => checkZipBudget(key, n)).not.toThrow();
  expect(() => checkZipBudget(key, limit + 1)).toThrow(/上限|16 MiB/);
});

it.each<[string, (v: DataView, c: number, e: number, b: Uint8Array) => void, RegExp]>([
  ["encrypted", (v,c) => v.setUint16(c+8,1,true), /暗号/],
  ["descriptor", (v,c) => v.setUint16(c+8,8,true), /保存形式/],
  ["deflate", (v,c) => v.setUint16(c+10,8,true), /圧縮方式/],
  ["split", (v,c,e) => v.setUint16(e+4,1,true), /分割/],
  ["zip64", (v,c) => v.setUint32(c+42,0xffffffff,true), /ZIP64/],
  ["count", (v,c,e) => v.setUint16(e+10,22,true), /上限/],
  ["missing", (v,c,e) => v.setUint16(e+10,20,true), /そろって|読み込め/],
  ["symlink", (v,c) => v.setUint32(c+38,0xa0000000,true), /構成/],
  ["root", (v,c,e,b) => { b[30] = b[c+46] = 47; }, /構成/],
  ["name", (v,c,e,b) => { b[31]++; }, /構成|読み込め/],
  ["offset", (v,c) => v.setUint32(c+42,c,true), /読み込め/],
  ["local size", v => v.setUint32(18,0,true), /読み込め/],
  ["local CRC", v => v.setUint32(14,0,true), /読み込め/],
  ["payload", (v,c,e,b) => { b[30+v.getUint16(26,true)] ^= 1; }, /破損/],
  ["digest", (v,c,e,b) => {
    const replacement = new TextEncoder().encode("rig-" + "0".repeat(64));
    for (let i=0; i<e; i++) if (b[i]===114 && b[i+1]===105 && b[i+2]===103 && b[i+3]===45 && b[i+68]===47)
      b.set(replacement,i);
  }, /識別子/]
])("rejects %s before decoding", async (_, mutate, reason) => {
  const b = zip.slice(), v = new DataView(b.buffer), e = b.length - 22;
  mutate(v, v.getUint32(e+16,true), e, b);
  await expect(read(b)).rejects.toThrow(reason);
  expect(createImageBitmap).not.toHaveBeenCalled();
});

it("checks contract even with matching CRC and SHA", async () => {
  for (const index of [0,1]) {
    const bad = files.map(f => ({ ...f, bytes: f.bytes.slice() }));
    bad[index].bytes[0] = 0;
    await expect(read(await createLayeredRigPackageZip(bad))).rejects.toThrow(/v1/);
  }
  expect(createImageBitmap).not.toHaveBeenCalled();
});
it("releases late decodes after failure or cancellation", async () => {
  vi.mocked(createImageBitmap).mockRejectedValueOnce(new Error("bad"));
  await expect(read()).rejects.toThrow(/プレビュー/);
  expect(close).toHaveBeenCalledTimes(19);
  close.mockClear();
  const controller = new AbortController();
  vi.mocked(createImageBitmap).mockImplementationOnce(async () => {
    await Promise.resolve();
    controller.abort();
    return { close, width: 1, height: 1 } as ImageBitmap;
  });
  await expect(read(zip, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(close).toHaveBeenCalledTimes(20);
  expect(drawImage).not.toHaveBeenCalled();
});
it("rejects oversized input before reading, truncation and trailing data", async () => {
  const arrayBuffer = vi.fn();
  await expect(importLayeredRigZipFile({ size: 16777217, arrayBuffer } as unknown as File)).rejects.toThrow(/16 MiB/);
  expect(arrayBuffer).not.toHaveBeenCalled();
  for (const b of [zip.slice(0,-1), new Uint8Array(), Uint8Array.from([...zip,0])])
    await expect(read(b)).rejects.toThrow(/ZIP/);
});

it("uses canonical digest order and preserves a differently ordered directory", async () => {
  const reordered = zip.slice();
  const view = new DataView(reordered.buffer);
  const end = zip.length - 22;
  const start = view.getUint32(end + 16, true);
  const firstEnd = start + 46 + view.getUint16(start + 28, true);
  reordered.set(zip.subarray(firstEnd, end), start);
  reordered.set(zip.subarray(start, firstEnd), end - (firstEnd - start));
  const result = await read(reordered);
  expect(result.packageHash).toBe(hash);
  expect(Buffer.from(result.zip).equals(reordered)).toBe(true);
});

it("discards a late read or digest and never starts image decoding", async () => {
  const controller = new AbortController();
  const file = new File([zip], "rig.zip");
  vi.spyOn(file, "arrayBuffer").mockImplementation(async () => {
    controller.abort();
    return zip.buffer;
  });
  await expect(importLayeredRigZipFile(file, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  const during = new AbortController();
  vi.stubGlobal("crypto", { subtle: { digest: async () => {
    during.abort();
    return new ArrayBuffer(32);
  } } });
  await expect(read(zip, during.signal)).rejects.toMatchObject({ name: "AbortError" });
  vi.stubGlobal("crypto", {});
  await expect(read()).rejects.toThrow(/HTTPS/);
  expect(createImageBitmap).not.toHaveBeenCalled();
});

it("distinguishes unknown schemas and releases all images when canvas export fails", async () => {
  const json = JSON.parse(new TextDecoder().decode(files[0].bytes));
  json.schemaVersion = 2;
  const bytes = new TextEncoder().encode(JSON.stringify(json));
  const invalid = await createLayeredRigPackageZip([{ name: "rig.json", bytes }, ...files.slice(1)]);
  await expect(read(invalid)).rejects.toThrow(/v1 以外/);
  expect(createImageBitmap).not.toHaveBeenCalled();
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({ drawImage }), toDataURL: () => "data:," }) });
  await expect(read()).rejects.toThrow(/プレビュー/);
  expect(close).toHaveBeenCalledTimes(20);
});
