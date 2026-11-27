import Foundation

public enum WAV {
    public static let sampleRate = 16_000

    /// 16-bit PCM mono WAV at `sampleRate`.
    public static func encode(_ samples: [Float]) -> Data {
        var pcm = Data(capacity: samples.count * 2)
        for s in samples {
            let v = Int16(max(-1, min(1, s)) * Float(Int16.max))
            withUnsafeBytes(of: v.littleEndian) { pcm.append(contentsOf: $0) }
        }
        var out = Data()
        func u32(_ v: UInt32) { withUnsafeBytes(of: v.littleEndian) { out.append(contentsOf: $0) } }
        func u16(_ v: UInt16) { withUnsafeBytes(of: v.littleEndian) { out.append(contentsOf: $0) } }
        out.append(contentsOf: Array("RIFF".utf8)); u32(UInt32(36 + pcm.count))
        out.append(contentsOf: Array("WAVE".utf8))
        out.append(contentsOf: Array("fmt ".utf8)); u32(16); u16(1); u16(1)
        u32(UInt32(sampleRate)); u32(UInt32(sampleRate * 2)); u16(2); u16(16)
        out.append(contentsOf: Array("data".utf8)); u32(UInt32(pcm.count))
        out.append(pcm)
        return out
    }

    public enum DecodeError: Error { case notWAV, unsupportedFormat, truncated }

    /// Decodes 16-bit PCM mono WAV at `sampleRate`. Used by tests, the CLI, and the fake audio source.
    public static func decode(_ data: Data) throws -> [Float] {
        let bytes = [UInt8](data)
        guard bytes.count >= 12, String(bytes: bytes[0..<4], encoding: .ascii) == "RIFF",
              String(bytes: bytes[8..<12], encoding: .ascii) == "WAVE" else { throw DecodeError.notWAV }
        func u32(_ i: Int) -> Int { Int(bytes[i]) | Int(bytes[i + 1]) << 8 | Int(bytes[i + 2]) << 16 | Int(bytes[i + 3]) << 24 }
        func u16(_ i: Int) -> Int { Int(bytes[i]) | Int(bytes[i + 1]) << 8 }
        var i = 12
        var format: (tag: Int, channels: Int, rate: Int, bits: Int)?
        while i + 8 <= bytes.count {
            let id = String(bytes: bytes[i..<i + 4], encoding: .ascii)
            let size = u32(i + 4)
            let body = i + 8
            guard body + size <= bytes.count else { throw DecodeError.truncated }
            if id == "fmt " {
                guard size >= 16 else { throw DecodeError.truncated }
                format = (u16(body), u16(body + 2), u32(body + 4), u16(body + 14))
            } else if id == "data" {
                guard let f = format else { throw DecodeError.notWAV }
                guard f.tag == 1, f.channels == 1, f.bits == 16, f.rate == sampleRate else { throw DecodeError.unsupportedFormat }
                guard size % 2 == 0 else { throw DecodeError.truncated }
                var out = [Float]()
                out.reserveCapacity(size / 2)
                var j = body
                while j < body + size {
                    out.append(Float(Int16(bitPattern: UInt16(u16(j)))) / Float(Int16.max))
                    j += 2
                }
                return out
            }
            i = body + size + (size & 1)
        }
        throw DecodeError.notWAV
    }
}
