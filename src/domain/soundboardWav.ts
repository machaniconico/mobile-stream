import { bounded, soundboardLimits, soundboardRates, type SoundboardBus } from "./soundboard";

export function soundboardChecksum(pcm: Int16Array) {
  let hash = 0x811c9dc5;
  for (const sample of pcm) {
    hash = Math.imul(hash ^ (sample & 255), 0x01000193);
    hash = Math.imul(hash ^ ((sample >> 8) & 255), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function encodeWavPcm16(pcm: Int16Array, rate: number, channels: number) {
  const bytes = new Uint8Array(44 + pcm.byteLength),
    view = new DataView(bytes.buffer);
  const tag = (i: number, s: string) =>
    bytes.set(
      [...s].map((c) => c.charCodeAt(0)),
      i
    );
  const short = (i: number, n: number) => view.setUint16(i, n, true);
  const long = (i: number, n: number) => view.setUint32(i, n, true);
  tag(0, "RIFF");
  long(4, bytes.length - 8);
  tag(8, "WAVEfmt ");
  long(16, 16);
  short(20, 1);
  short(22, channels);
  long(24, rate);
  long(28, rate * channels * 2);
  short(32, channels * 2);
  short(34, 16);
  tag(36, "data");
  long(40, pcm.byteLength);
  pcm.forEach((v, i) => short(44 + i * 2, v));
  return bytes;
}

const fail = <T extends string>(code: T) => ({ ok: false, code }) as const;
export function parseSoundboardWav(bytes: Uint8Array, kind: SoundboardBus) {
  const limits = soundboardLimits[kind];
  if (bytes.length > limits.bytes) return fail("file-too-large");
  const corrupt = fail("corrupt-file");
  if (bytes.length < 12) return corrupt;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (i: number) => String.fromCharCode(...bytes.subarray(i, i + 4));
  const short = (i: number) => view.getUint16(i, true);
  const long = (i: number) => view.getUint32(i, true);
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return fail("unsupported-format");
  let fmt = 0,
    size = 0,
    data = 0,
    length = 0;
  for (let i = 12, count = 0; i + 8 <= bytes.length && count < 64; count++) {
    const name = tag(i),
      n = long(i + 4);
    i += 8;
    if (name === "data") {
      data = i;
      length = Math.min(n, bytes.length - i);
      break;
    }
    if (n > bytes.length - i) return corrupt;
    if (name === "fmt ") {
      if (n < 16 || fmt) return corrupt;
      fmt = i;
      size = n;
    }
    i += n + (n & 1);
  }
  if (!fmt || !data) return corrupt;
  let format = short(fmt);
  if (format === 65534) {
    if (size < 40 || short(fmt + 16) < 22) return fail("unsupported-encoding");
    format = long(fmt + 24);
    if (long(fmt + 28) !== 0x00100000 || long(fmt + 32) !== 0xaa000080 || long(fmt + 36) !== 0x719b3800)
      return fail("unsupported-encoding");
  }
  const bits = short(fmt + 14),
    width = bits / 8,
    channels = short(fmt + 2),
    align = short(fmt + 12),
    sampleRate = long(fmt + 4);
  if (!((format === 1 && [8, 16, 24, 32].includes(bits)) || (format === 3 && bits === 32)))
    return fail("unsupported-encoding");
  if (align !== channels * width) return corrupt;
  if (channels !== 1 && channels !== 2) return fail("unsupported-channel-layout");
  if (!soundboardRates.includes(sampleRate)) return fail("unsupported-sample-rate");
  const frames = Math.floor(length / align);
  if (!frames) return fail("empty-audio");
  const ms = (frames * 1000) / sampleRate;
  if (ms < limits.minMs) return fail("duration-too-short");
  if (ms > limits.maxMs) return fail("duration-too-long");
  const pcm = new Int16Array(frames * channels);
  for (let i = 0, p = data; i < pcm.length; i++, p += width) {
    // For signed integers the high two bytes implement floor division exactly.
    pcm[i] =
      format === 3
        ? Math.round(bounded(view.getFloat32(p, true), 0, -1, 1) * 32767)
        : width === 1
          ? (bytes[p] - 128) * 256
          : view.getInt16(p + width - 2, true);
  }
  return {
    ok: true,
    pcm,
    sampleRate,
    channels,
    durationMs: Math.round(ms),
    byteLength: pcm.byteLength,
    checksum: soundboardChecksum(pcm)
  } as const;
}
