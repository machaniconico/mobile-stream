// S7 independent acceptance tests (SPEC §3.2, §6.1). Locked before implementation.
import { describe, expect, it } from "vitest";
import { encodeWavPcm16, parseSoundboardWav, soundboardChecksum } from "./soundboardWav";

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
const u16 = (v: number) => [v & 255, (v >>> 8) & 255];
const u32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];

const chunk = (id: string, body: ArrayLike<number>, declared = body.length): number[] => [
  ...ascii(id), ...u32(declared), ...Array.from(body), ...(body.length % 2 ? [0] : [])
];

interface Fmt { tag?: number; channels?: number; rate?: number; bits?: number; blockAlign?: number; extra?: number[] }

const fmt = ({ tag = 1, channels = 1, rate = 48000, bits = 16, blockAlign, extra = [] }: Fmt = {}) => {
  const align = blockAlign ?? channels * Math.ceil(bits / 8);
  return chunk("fmt ", [
    ...u16(tag), ...u16(channels), ...u32(rate), ...u32(rate * align), ...u16(align), ...u16(bits), ...extra
  ]);
};

const riff = (...chunks: ArrayLike<number>[]): Uint8Array => {
  const size = chunks.reduce((total, c) => total + c.length, 0);
  const out = new Uint8Array(12 + size);
  out.set([...ascii("RIFF"), ...u32(4 + size), ...ascii("WAVE")]);
  let offset = 12;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
};

const dataChunk = (body: Uint8Array, declared = body.length): Uint8Array => {
  const out = new Uint8Array(8 + body.length + (body.length % 2));
  out.set([...ascii("data"), ...u32(declared)]);
  out.set(body, 8);
  return out;
};

const wav = (options: Fmt, body: Uint8Array) => riff(fmt(options), dataChunk(body));

const guid = (subformat: number) => [
  ...u16(22), ...u16(16), ...u32(0),
  ...u16(subformat), 0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71
];

const ok = (bytes: Uint8Array, kind: "bgm" | "se" = "se") => {
  const result = parseSoundboardWav(bytes, kind);
  if (!result.ok) throw new Error(`expected success, got ${result.code}`);
  return result;
};
const code = (bytes: Uint8Array, kind: "bgm" | "se" = "se") => {
  const result = parseSoundboardWav(bytes, kind);
  return result.ok ? "ok" : result.code;
};

const FIXED_CODES = [
  "unsupported-format", "unsupported-encoding", "unsupported-channel-layout", "unsupported-sample-rate",
  "file-too-large", "duration-too-short", "duration-too-long", "corrupt-file", "empty-audio"
];

/** Mono PCM16 whose first samples are `head`, padded to satisfy the 50 ms SE minimum at 48 kHz. */
const padded = (head: number[], frames = 4800) => {
  const pcm = new Int16Array(frames);
  pcm.set(head);
  return pcm;
};

/** Raw little-endian body with `values` first, padded with `silence` frames. */
const body = (bytesPerSample: number, values: number[][], silence: number, frames = 4800) => {
  const out = new Uint8Array(frames * bytesPerSample);
  for (let i = 0; i < frames; i++) {
    for (let b = 0; b < bytesPerSample; b++) out[i * bytesPerSample + b] = silence;
  }
  values.forEach((bytes, i) => out.set(bytes, i * bytesPerSample));
  return out;
};

describe("soundboard WAV", () => {
  it("SB-WAV-01 encodes a canonical 44 byte header", () => {
    const pcm = Int16Array.from([1, -1, 2, -2, 3, -3, 32767, -32768]);
    const bytes = encodeWavPcm16(pcm, 48000, 2);
    expect(bytes.length).toBe(60);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const text = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
    expect([text(0), text(8), text(12), text(36)]).toEqual(["RIFF", "WAVE", "fmt ", "data"]);
    expect(view.getUint32(4, true)).toBe(52);
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(48000);
    expect(view.getUint32(28, true)).toBe(192000);
    expect(view.getUint16(32, true)).toBe(4);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(16);
    expect(Array.from({ length: 8 }, (_, i) => view.getInt16(44 + i * 2, true))).toEqual(Array.from(pcm));
  });

  it("SB-WAV-02 round-trips PCM16", () => {
    for (const rate of [44100, 48000]) {
      for (const channels of [1, 2] as const) {
        const pcm = Int16Array.from({ length: (rate / 10) * channels }, (_, i) => ((i * 7919) % 65536) - 32768);
        const result = ok(encodeWavPcm16(pcm, rate, channels));
        expect(Array.from(result.pcm)).toEqual(Array.from(pcm));
        expect(result).toMatchObject({
          sampleRate: rate, channels, durationMs: 100, byteLength: pcm.length * 2,
          checksum: soundboardChecksum(pcm)
        });
      }
    }
  });

  it("SB-WAV-03 converts 8, 24, 32 bit and float", () => {
    const head = (bytes: Uint8Array, count: number) => Array.from(ok(bytes).pcm.subarray(0, count));
    expect(head(wav({ bits: 8 }, body(1, [[0], [128], [255]], 128)), 3)).toEqual([-32768, 0, 32512]);
    expect(head(wav({ bits: 24 }, body(3, [
      [0x00, 0x00, 0x80], [0, 0, 0], [0xff, 0xff, 0x7f], [0xff, 0xff, 0xff]
    ], 0)), 4)).toEqual([-32768, 0, 32767, -1]);
    expect(head(wav({ bits: 32 }, body(4, [
      u32(0x80000000), u32(0), u32(0x7fffffff), u32(0xffffffff)
    ], 0)), 4)).toEqual([-32768, 0, 32767, -1]);

    const floats = [-1, 0, 1, NaN, Infinity, -Infinity, 1.5, -1.5, 0.5];
    const encoded = floats.map((value) => Array.from(new Uint8Array(Float32Array.of(value).buffer)));
    expect(head(wav({ tag: 3, bits: 32 }, body(4, encoded, 0)), floats.length)).toEqual([
      -32767, 0, 32767, 0, 0, 0, 32767, -32767, Math.round(0.5 * 32767)
    ]);
  });

  it("SB-WAV-04 parses extensible format", () => {
    const pcm = padded([11, -22, 33]);
    const data = new Uint8Array(pcm.buffer);
    const result = ok(wav({ tag: 0xfffe, extra: guid(1) }, data));
    expect(Array.from(result.pcm.subarray(0, 3))).toEqual([11, -22, 33]);
    expect(code(wav({ tag: 0xfffe, extra: guid(2) }, data))).toBe("unsupported-encoding");
  });

  it("SB-WAV-05 skips unknown chunks with odd padding", () => {
    const pcm = padded([5, 6, 7]);
    const bytes = riff(fmt(), chunk("LIST", [1, 2, 3, 4, 5]), dataChunk(new Uint8Array(pcm.buffer)));
    expect(Array.from(ok(bytes).pcm.subarray(0, 3))).toEqual([5, 6, 7]);
  });

  it("SB-WAV-06 rejects non-WAV containers", () => {
    const valid = encodeWavPcm16(padded([1]), 48000, 1);
    const relabel = (magic: string) => {
      const copy = valid.slice();
      copy.set(ascii(magic));
      return copy;
    };
    for (const magic of ["RF64", "BW64", "ID3\u0003", "OggS"]) {
      expect(code(relabel(magic)), magic).toBe("unsupported-format");
    }
    expect(code(valid.slice(0, 11))).toBe("corrupt-file");
  });

  it("SB-WAV-07 rejects compressed encodings", () => {
    const data = new Uint8Array(19200);
    for (const tag of [2, 6, 7, 85]) expect(code(wav({ tag }, data)), `tag ${tag}`).toBe("unsupported-encoding");
    expect(code(wav({ tag: 3, bits: 64 }, data))).toBe("unsupported-encoding");
    expect(code(wav({ bits: 12, blockAlign: 2 }, data))).toBe("unsupported-encoding");
  });

  it("SB-WAV-08 rejects unsupported layouts and rates", () => {
    const data = new Uint8Array(19200);
    for (const channels of [0, 3, 6]) {
      expect(code(wav({ channels }, data)), `${channels}ch`).toBe("unsupported-channel-layout");
    }
    for (const rate of [96000, 7999, 0]) {
      expect(code(wav({ rate }, data)), `${rate}Hz`).toBe("unsupported-sample-rate");
    }
  });

  it("SB-WAV-09 enforces duration bounds per kind", () => {
    // 8 kHz mono keeps fixtures small: 8 frames per millisecond.
    const at = (frames: number, kind: "bgm" | "se") => code(wav({ rate: 8000 }, new Uint8Array(frames * 2)), kind);
    expect(at(392, "se")).toBe("duration-too-short");
    expect(at(400, "se")).toBe("ok");
    expect(at(80_000, "se")).toBe("ok");
    expect(at(80_008, "se")).toBe("duration-too-long");
    expect(at(7_992, "bgm")).toBe("duration-too-short");
    expect(at(8_000, "bgm")).toBe("ok");
    expect(at(1_440_000, "bgm")).toBe("ok");
    expect(at(1_440_008, "bgm")).toBe("duration-too-long");
  }, 30_000);

  it("SB-WAV-10 enforces size bounds before parsing", () => {
    expect(code(new Uint8Array(8 * 1024 * 1024 + 1), "se")).toBe("file-too-large");
    expect(code(new Uint8Array(8 * 1024 * 1024 + 1), "bgm")).toBe("unsupported-format");
  });

  it("SB-WAV-11 survives truncated and hostile headers", () => {
    const data = new Uint8Array(9600);
    const hostile = riff(fmt(), dataChunk(data, 0xffffffff));
    const truncated = ok(hostile);
    expect(truncated.pcm.length).toBe(4800);
    expect(truncated.byteLength).toBe(9600);
    expect(code(riff(fmt(), chunk("LIST", [1, 2, 3, 4], 100_000)))).toBe("corrupt-file");
    expect(code(riff(dataChunk(data)))).toBe("corrupt-file");
    expect(code(wav({ blockAlign: 3 }, data))).toBe("corrupt-file");
    const junk = Array.from({ length: 65 }, () => chunk("JUNK", [0, 0]));
    expect(code(riff(fmt(), ...junk, dataChunk(data)))).toBe("corrupt-file");
    expect(code(wav({}, new Uint8Array(0)))).toBe("empty-audio");
  });

  it("SB-WAV-12 never throws on fuzzed bytes", () => {
    let seed = 0x5b0a12d;
    const random = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return seed >>> 0;
    };
    const check = (bytes: Uint8Array, kind: "bgm" | "se") => {
      const result = parseSoundboardWav(bytes, kind);
      if (result.ok) {
        expect(result.byteLength).toBe(result.pcm.length * 2);
        expect(result.byteLength).toBeLessThanOrEqual(bytes.length * 2);
      } else {
        expect(FIXED_CODES).toContain(result.code);
      }
    };
    const magic = [...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WAVE"), ...ascii("fmt ")];
    for (let i = 0; i < 1000; i++) {
      const bytes = Uint8Array.from({ length: random() % 200 }, () => random() & 255);
      // Half of the cases carry a valid prefix so the fuzz reaches the chunk walker.
      if (i % 2 && bytes.length >= magic.length) bytes.set(magic);
      check(bytes, i % 3 ? "se" : "bgm");
    }
    const valid = encodeWavPcm16(new Int16Array(500), 8000, 1);
    for (let i = 0; i < 500; i++) {
      const copy = valid.slice();
      const at = i % 2 ? random() % 44 : random() % copy.length;
      copy[at] ^= 1 + (random() % 255);
      check(copy, "se");
    }
  }, 30_000);

  it("SB-WAV-13 computes FNV-1a checksums", () => {
    const fnv = (bytes: number[]) =>
      bytes.reduce((hash, byte) => Math.imul(hash ^ byte, 0x01000193) >>> 0, 0x811c9dc5)
        .toString(16).padStart(8, "0");
    expect(soundboardChecksum(new Int16Array(0))).toBe("811c9dc5");
    expect(soundboardChecksum(Int16Array.of(0))).toBe(fnv([0, 0]));
    expect(soundboardChecksum(Int16Array.of(1, -1))).toBe(fnv([0x01, 0x00, 0xff, 0xff]));
  });
});
