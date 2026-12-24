import Foundation

struct LiveCasterSoundboardWavClip {
    let pcm: [Int16]
    let sampleRate, channels, durationMs, byteLength: Int
    let checksum: String
}

enum LiveCasterSoundboardWavResult {
    case success(LiveCasterSoundboardWavClip)
    case failure(String)
}

enum LiveCasterSoundboardWavImporter {
    static func parse(_ data: Data, kind: String) -> LiveCasterSoundboardWavResult {
        guard data.count <= (kind == "bgm" ? 64 : 8) * 1024 * 1024 else { return .failure("file-too-large") }
        let corrupt = LiveCasterSoundboardWavResult.failure("corrupt-file")
        guard data.count >= 12 else { return corrupt }
        return data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
            func word(_ i: Int) -> Int { Int(bytes[i]) | Int(bytes[i+1]) << 8 }
            func long(_ i: Int) -> Int { word(i) | word(i+2) << 16 }
            guard long(0) == 0x46464952, long(8) == 0x45564157 else { return .failure("unsupported-format") }
            var offset = 12, fmt = 0, size = 0, start = 0, length = 0
            for _ in 0..<64 {
                guard offset + 8 <= bytes.count else { return corrupt }
                let tag = long(offset), n = long(offset + 4)
                offset += 8
                if tag == 0x61746164 {
                    start = offset
                    length = min(n, bytes.count - offset)
                    break
                }
                guard n <= bytes.count - offset else { return corrupt }
                if tag == 0x20746d66 {
                    guard n >= 16, fmt == 0 else { return corrupt }
                    fmt = offset
                    size = n
                }
                offset += n + n % 2
            }
            guard fmt > 0, start > 0 else { return corrupt }
            var format = word(fmt)
            if format == 65534 {
                guard size >= 40, word(fmt+16) >= 22, long(fmt+28) == 0x00100000,
                      long(fmt+32) == 0xaa000080, long(fmt+36) == 0x719b3800 else {
                    return .failure("unsupported-encoding")
                }
                format = long(fmt+24)
            }
            let channels = word(fmt+2), rate = long(fmt+4), align = word(fmt+12), bits = word(fmt+14)
            guard (format == 1 && [8,16,24,32].contains(bits)) || (format == 3 && bits == 32) else {
                return .failure("unsupported-encoding")
            }
            let width = bits / 8
            guard align == channels * width else { return corrupt }
            guard (1...2).contains(channels) else { return .failure("unsupported-channel-layout") }
            guard LiveCasterSoundboardClipStore.rates.contains(rate) else { return .failure("unsupported-sample-rate") }
            let frames = length / align
            guard frames > 0 else { return .failure("empty-audio") }
            let ms = Double(frames * 1000) / Double(rate)
            guard ms >= (kind == "bgm" ? 1000 : 50) else { return .failure("duration-too-short") }
            guard ms <= (kind == "bgm" ? 180000 : 10000) else { return .failure("duration-too-long") }
            var pcm = [Int16](repeating: 0, count: frames * channels)
            for i in pcm.indices {
                let p = start + i * width
                if format == 3 {
                    let x = Double(Float(bitPattern: UInt32(long(p))))
                    pcm[i] = x.isFinite ? Int16(floor(min(1, max(-1, x)) * 32767 + 0.5)) : 0
                } else {
                    pcm[i] = width == 1 ? (Int16(bytes[p]) - 128) * 256 : Int16(truncatingIfNeeded: word(p + width - 2))
                }
            }
            let checksum = pcm.withUnsafeBytes { LiveCasterSoundboardClipStore.checksum(Data($0)) }
            return .success(.init(pcm: pcm, sampleRate: rate, channels: channels, durationMs: Int(ms.rounded()),
                                  byteLength: pcm.count * 2, checksum: checksum))
        }
    }
}
