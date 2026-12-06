import CoreGraphics
import CoreImage
import CoreVideo
import Foundation

struct BroadcastVideoAspectFitLayout: Equatable {
    let outputBounds: CGRect
    let destinationRect: CGRect
    let scale: CGFloat

    static func make(sourceExtent: CGRect, outputSize: CGSize) -> BroadcastVideoAspectFitLayout? {
        guard
            sourceExtent.minX.isFinite,
            sourceExtent.minY.isFinite,
            sourceExtent.width.isFinite,
            sourceExtent.height.isFinite,
            outputSize.width.isFinite,
            outputSize.height.isFinite,
            sourceExtent.width > 0,
            sourceExtent.height > 0,
            outputSize.width > 0,
            outputSize.height > 0
        else {
            return nil
        }

        let scale = min(
            outputSize.width / sourceExtent.width,
            outputSize.height / sourceExtent.height
        )
        let scaledSize = CGSize(
            width: sourceExtent.width * scale,
            height: sourceExtent.height * scale
        )
        let outputBounds = CGRect(origin: .zero, size: outputSize)
        let destinationRect = CGRect(
            x: (outputSize.width - scaledSize.width) / 2,
            y: (outputSize.height - scaledSize.height) / 2,
            width: scaledSize.width,
            height: scaledSize.height
        )
        return BroadcastVideoAspectFitLayout(
            outputBounds: outputBounds,
            destinationRect: destinationRect,
            scale: scale
        )
    }
}

final class BroadcastVideoFrameRenderer {
    private let context: CIContext
    private let fallbackColorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
    private let backgroundColor = CIColor(red: 0, green: 0, blue: 0, alpha: 1)

    init(context: CIContext = CIContext(options: nil)) {
        self.context = context
    }

    @discardableResult
    func renderAspectFit(
        inputPixelBuffer: CVPixelBuffer,
        outputPixelBuffer: CVPixelBuffer,
        exifOrientation: Int32 = 1
    ) -> Bool {
        let sourceImage = CIImage(cvPixelBuffer: inputPixelBuffer)
        let outputSize = CGSize(
            width: CVPixelBufferGetWidth(outputPixelBuffer),
            height: CVPixelBufferGetHeight(outputPixelBuffer)
        )
        guard let framedImage = aspectFitImage(
            sourceImage,
            outputSize: outputSize,
            exifOrientation: exifOrientation
        ) else {
            return false
        }

        let outputBounds = CGRect(origin: .zero, size: outputSize)
        CVBufferPropagateAttachments(inputPixelBuffer, outputPixelBuffer)
        context.render(
            framedImage,
            to: outputPixelBuffer,
            bounds: outputBounds,
            colorSpace: sourceImage.colorSpace ?? fallbackColorSpace
        )
        return true
    }

    func aspectFitImage(
        _ sourceImage: CIImage,
        outputSize: CGSize,
        exifOrientation: Int32 = 1
    ) -> CIImage? {
        let normalizedOrientation = (1...8).contains(Int(exifOrientation)) ? exifOrientation : 1
        let orientedImage = sourceImage.oriented(forExifOrientation: normalizedOrientation)
        guard let layout = BroadcastVideoAspectFitLayout.make(
            sourceExtent: orientedImage.extent,
            outputSize: outputSize
        ) else {
            return nil
        }

        let normalizedImage = orientedImage.transformed(
            by: CGAffineTransform(
                translationX: -orientedImage.extent.minX,
                y: -orientedImage.extent.minY
            )
        )
        let scaledImage = normalizedImage.transformed(
            by: CGAffineTransform(scaleX: layout.scale, y: layout.scale)
        )
        let positionedImage = scaledImage.transformed(
            by: CGAffineTransform(
                translationX: layout.destinationRect.minX,
                y: layout.destinationRect.minY
            )
        )
        let backgroundImage = CIImage(color: backgroundColor).cropped(to: layout.outputBounds)
        return positionedImage.composited(over: backgroundImage).cropped(to: layout.outputBounds)
    }

    func colorSpace(for pixelBuffer: CVPixelBuffer) -> CGColorSpace {
        return CIImage(cvPixelBuffer: pixelBuffer).colorSpace ?? fallbackColorSpace
    }
}
