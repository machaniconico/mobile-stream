import CoreGraphics
import CoreImage
import CoreMedia
import CoreVideo
import Foundation

final class BroadcastSceneTransitionFrameBlender {
    typealias PixelBufferFactory = (_ width: Int, _ height: Int) -> CVPixelBuffer?

    private let width: Int
    private let height: Int
    private let pixelBufferFactory: PixelBufferFactory
    private let pixelBufferPool: BroadcastPixelBufferPool?
    private let context = CIContext(options: [
        .cacheIntermediates: false
    ])
    private lazy var videoFrameRenderer = BroadcastVideoFrameRenderer(context: context)

    init(
        width: Int,
        height: Int,
        pixelBufferPool: BroadcastPixelBufferPool? = nil,
        pixelBufferFactory: PixelBufferFactory? = nil
    ) {
        self.width = max(width, 1)
        self.height = max(height, 1)
        if let pixelBufferFactory {
            self.pixelBufferPool = nil
            self.pixelBufferFactory = pixelBufferFactory
        } else {
            let pool = pixelBufferPool ?? BroadcastPixelBufferPool(width: self.width, height: self.height)
            self.pixelBufferPool = pool
            self.pixelBufferFactory = { _, _ in pool.makePixelBuffer() }
        }
    }

    func blend(
        outgoing outgoingSampleBuffer: CMSampleBuffer,
        incoming incomingSampleBuffer: CMSampleBuffer,
        source sourceSampleBuffer: CMSampleBuffer,
        progress: Double
    ) -> CMSampleBuffer? {
        guard
            let outgoingPixelBuffer = CMSampleBufferGetImageBuffer(outgoingSampleBuffer),
            let incomingPixelBuffer = CMSampleBufferGetImageBuffer(incomingSampleBuffer),
            let sourcePixelBuffer = CMSampleBufferGetImageBuffer(sourceSampleBuffer),
            let outputPixelBuffer = pixelBufferFactory(width, height)
        else {
            return nil
        }

        let amount = BroadcastSceneTransitionBlendMath.clampedProgress(progress)
        let outputSize = CGSize(width: width, height: height)
        guard
            let outgoingImage = videoFrameRenderer.aspectFitImage(
                CIImage(cvPixelBuffer: outgoingPixelBuffer),
                outputSize: outputSize
            ),
            let incomingImage = videoFrameRenderer.aspectFitImage(
                CIImage(cvPixelBuffer: incomingPixelBuffer),
                outputSize: outputSize
            )
        else {
            return nil
        }
        let blendedImage: CIImage
        if amount <= 0 {
            blendedImage = outgoingImage
        } else if amount >= 1 {
            blendedImage = incomingImage
        } else {
            guard let filter = CIFilter(name: "CIDissolveTransition") else {
                return nil
            }
            filter.setValue(outgoingImage, forKey: kCIInputImageKey)
            filter.setValue(incomingImage, forKey: kCIInputTargetImageKey)
            filter.setValue(amount, forKey: kCIInputTimeKey)
            guard let outputImage = filter.outputImage else {
                return nil
            }
            blendedImage = outputImage
        }

        let bounds = CGRect(x: 0, y: 0, width: width, height: height)
        CVBufferPropagateAttachments(sourcePixelBuffer, outputPixelBuffer)
        context.render(
            blendedImage.cropped(to: bounds),
            to: outputPixelBuffer,
            bounds: bounds,
            colorSpace: videoFrameRenderer.colorSpace(for: sourcePixelBuffer)
        )
        return Self.makeSampleBuffer(pixelBuffer: outputPixelBuffer, sourceSampleBuffer: sourceSampleBuffer)
    }

    private static func makeSampleBuffer(
        pixelBuffer: CVPixelBuffer,
        sourceSampleBuffer: CMSampleBuffer
    ) -> CMSampleBuffer? {
        var formatDescription: CMVideoFormatDescription?
        let formatStatus = CMVideoFormatDescriptionCreateForImageBuffer(
            allocator: kCFAllocatorDefault,
            imageBuffer: pixelBuffer,
            formatDescriptionOut: &formatDescription
        )
        guard formatStatus == noErr, let formatDescription else {
            return nil
        }

        var timing = CMSampleTimingInfo(
            duration: CMSampleBufferGetDuration(sourceSampleBuffer),
            presentationTimeStamp: CMSampleBufferGetPresentationTimeStamp(sourceSampleBuffer),
            decodeTimeStamp: CMSampleBufferGetDecodeTimeStamp(sourceSampleBuffer)
        )
        var outputSampleBuffer: CMSampleBuffer?
        let sampleStatus = CMSampleBufferCreateReadyWithImageBuffer(
            allocator: kCFAllocatorDefault,
            imageBuffer: pixelBuffer,
            formatDescription: formatDescription,
            sampleTiming: &timing,
            sampleBufferOut: &outputSampleBuffer
        )
        return sampleStatus == noErr ? outputSampleBuffer : nil
    }
}
