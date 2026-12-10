import CoreGraphics
import Foundation
import ImageIO

protocol BroadcastLive2DTextureDecoding {
    func bounds(of data: Data) throws -> (width: Int, height: Int)
    func decode(_ data: Data, sampleSize: Int) throws -> BroadcastLive2DDecodedTexture
}

struct BroadcastLive2DDecodedTexture {
    let width: Int
    let height: Int
    let premultipliedRGBA: Data
}

struct BroadcastLive2DTextureDecoder: BroadcastLive2DTextureDecoding {
    func bounds(of data: Data) throws -> (width: Int, height: Int) {
        try dimensions(of: imageSource(data))
    }

    func decode(_ data: Data, sampleSize: Int) throws -> BroadcastLive2DDecodedTexture {
        guard sampleSize > 0 else { throw BroadcastLive2DRenderError.invalidInput("texture sample size") }
        let source = try imageSource(data)
        let bounds = try dimensions(of: source)
        let width = (bounds.width - 1) / sampleSize + 1
        let height = (bounds.height - 1) / sampleSize + 1
        let (rowBytes, rowOverflow) = width.multipliedReportingOverflow(by: 4)
        let (byteCount, sizeOverflow) = rowBytes.multipliedReportingOverflow(by: height)
        guard !rowOverflow, !sizeOverflow else {
            throw BroadcastLive2DRenderError.invalidInput("texture dimensions")
        }

        let image: CGImage?
        if sampleSize == 1 {
            image = CGImageSourceCreateImageAtIndex(source, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary)
        } else {
            image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceThumbnailMaxPixelSize: max(width, height),
                kCGImageSourceShouldCacheImmediately: true
            ] as CFDictionary)
        }
        guard let image, CGImageSourceGetStatusAtIndex(source, 0) == .statusComplete,
              let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) else {
            throw BroadcastLive2DRenderError.invalidInput("texture image")
        }

        var rgba = Data(count: byteCount)
        try rgba.withUnsafeMutableBytes { (bytes: UnsafeMutableRawBufferPointer) in
            guard let context = CGContext(
                data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: rowBytes,
                space: colorSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue
            ) else {
                throw BroadcastLive2DRenderError.memoryPressure
            }
            context.setBlendMode(.copy)
            context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        }
        return BroadcastLive2DDecodedTexture(width: width, height: height, premultipliedRGBA: rgba)
    }

    private func imageSource(_ data: Data) throws -> CGImageSource {
        guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              CGImageSourceGetStatus(source) == .statusComplete else {
            throw BroadcastLive2DRenderError.invalidInput("texture image")
        }
        return source
    }

    private func dimensions(of source: CGImageSource) throws -> (width: Int, height: Int) {
        guard let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int, width > 0,
              let height = properties[kCGImagePropertyPixelHeight] as? Int, height > 0 else {
            throw BroadcastLive2DRenderError.invalidInput("texture dimensions")
        }
        return (width, height)
    }
}
