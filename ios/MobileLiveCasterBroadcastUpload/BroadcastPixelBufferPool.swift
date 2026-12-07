import CoreVideo
import Foundation

final class BroadcastPixelBufferPool {
    private let pool: CVPixelBufferPool?

    init(width: Int, height: Int) {
        let normalizedWidth = max(width, 1)
        let normalizedHeight = max(height, 1)
        let poolAttributes: [CFString: Any] = [
            kCVPixelBufferPoolMinimumBufferCountKey: 3
        ]
        let pixelBufferAttributes: [CFString: Any] = [
            kCVPixelBufferWidthKey: normalizedWidth,
            kCVPixelBufferHeightKey: normalizedHeight,
            kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_32BGRA,
            kCVPixelBufferCGImageCompatibilityKey: true,
            kCVPixelBufferCGBitmapContextCompatibilityKey: true,
            kCVPixelBufferMetalCompatibilityKey: true,
            kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary
        ]
        var createdPool: CVPixelBufferPool?
        let status = CVPixelBufferPoolCreate(
            kCFAllocatorDefault,
            poolAttributes as CFDictionary,
            pixelBufferAttributes as CFDictionary,
            &createdPool
        )
        pool = status == kCVReturnSuccess ? createdPool : nil
    }

    func makePixelBuffer() -> CVPixelBuffer? {
        guard let pool else {
            return nil
        }
        var pixelBuffer: CVPixelBuffer?
        let status = CVPixelBufferPoolCreatePixelBuffer(
            kCFAllocatorDefault,
            pool,
            &pixelBuffer
        )
        return status == kCVReturnSuccess ? pixelBuffer : nil
    }

    func flushExcessBuffers() {
        guard let pool else {
            return
        }
        CVPixelBufferPoolFlush(pool, .excessBuffers)
    }
}
