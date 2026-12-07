import CoreGraphics
import Foundation
import ImageIO
import UIKit

struct BroadcastStillImageCacheResult {
    let image: UIImage
    let cacheKey: String?
}

final class BroadcastStillImageCache {
    static let shared = BroadcastStillImageCache()

    static let byteBudget = 24 * 1_024 * 1_024
    private static let maximumOutputPixelCount = 1_920 * 1_080
    private static let maximumOutputLongEdge = 1_920
    private static let targetPixelQuantum = 64
    private static let cacheKeyVersion = "v1"

    private struct FileSignature: Equatable {
        let path: String
        let byteCount: UInt64
        let modificationTimeBits: UInt64
        let fileNumber: UInt64

        var cacheToken: String {
            "\(path)|\(byteCount)|\(modificationTimeBits)|\(fileNumber)"
        }
    }

    private let lock = NSLock()
    private var imagesByKey: [String: UIImage] = [:]
    private var policy: BroadcastStillImageCachePolicy
    private var admission = BroadcastStillImageCacheAdmission()

    init(byteBudget: Int = BroadcastStillImageCache.byteBudget) {
        policy = BroadcastStillImageCachePolicy(byteBudget: byteBudget)
    }

    func loadFileImage(rawURI: String, targetPixelSize: CGSize) -> BroadcastStillImageCacheResult? {
        guard let fileURL = Self.fileURL(for: rawURI) else {
            return nil
        }
        let canonicalURL = fileURL.standardizedFileURL.resolvingSymlinksInPath()
        guard let signature = Self.fileSignature(for: canonicalURL) else {
            return nil
        }

        let boundedTarget = Self.boundedTargetPixelSize(targetPixelSize)
        guard boundedTarget.width > 0, boundedTarget.height > 0 else {
            return nil
        }
        let cacheKey = [
            Self.cacheKeyVersion,
            "decoded",
            signature.cacheToken,
            "\(boundedTarget.width)x\(boundedTarget.height)"
        ].joined(separator: "|")
        if let cachedImage = image(forKey: cacheKey) {
            return BroadcastStillImageCacheResult(image: cachedImage, cacheKey: cacheKey)
        }
        let admissionSnapshot = storageAdmissionSnapshot()
        guard admissionSnapshot.isEnabled else {
            return nil
        }

        guard let decodedImage = Self.downsampledImage(at: canonicalURL, targetPixelSize: boundedTarget) else {
            return nil
        }

        // Atomic asset replacement can race a decode. Return that frame without retaining a stale key.
        guard Self.fileSignature(for: canonicalURL) == signature else {
            return BroadcastStillImageCacheResult(image: decodedImage, cacheKey: nil)
        }
        return store(
            decodedImage,
            forKey: cacheKey,
            expectedGeneration: admissionSnapshot.generation
        )
    }

    func image(forKey key: String) -> UIImage? {
        lock.lock()
        defer { lock.unlock() }
        guard admission.isEnabled, let image = imagesByKey[key], policy.recordAccess(for: key) else {
            return nil
        }
        return image
    }

    func store(_ image: UIImage, forKey key: String) -> BroadcastStillImageCacheResult {
        store(image, forKey: key, expectedGeneration: nil)
    }

    func setStorageEnabled(_ enabled: Bool) {
        lock.lock()
        let shouldRemoveEntries = admission.setEnabled(enabled)
        if shouldRemoveEntries {
            _ = policy.removeAll()
            imagesByKey.removeAll(keepingCapacity: false)
        }
        lock.unlock()
    }

    private func store(
        _ image: UIImage,
        forKey key: String,
        expectedGeneration: UInt64?
    ) -> BroadcastStillImageCacheResult {
        let byteCount = Self.decodedByteCount(for: image)
        lock.lock()
        defer { lock.unlock() }

        guard admission.isEnabled else {
            return BroadcastStillImageCacheResult(image: image, cacheKey: nil)
        }
        if let existingImage = imagesByKey[key], policy.recordAccess(for: key) {
            return BroadcastStillImageCacheResult(image: existingImage, cacheKey: key)
        }
        if let expectedGeneration, !admission.permits(expectedGeneration: expectedGeneration) {
            return BroadcastStillImageCacheResult(image: image, cacheKey: nil)
        }

        let insertion = policy.insert(key: key, byteCount: byteCount)
        guard insertion.cached else {
            return BroadcastStillImageCacheResult(image: image, cacheKey: nil)
        }
        insertion.evictedKeys.forEach { imagesByKey.removeValue(forKey: $0) }
        imagesByKey[key] = image
        return BroadcastStillImageCacheResult(image: image, cacheKey: key)
    }

    func removeAll() {
        lock.lock()
        admission.invalidate()
        _ = policy.removeAll()
        imagesByKey.removeAll(keepingCapacity: false)
        lock.unlock()
    }

    private func storageAdmissionSnapshot() -> (isEnabled: Bool, generation: UInt64) {
        lock.lock()
        defer { lock.unlock() }
        return (admission.isEnabled, admission.generation)
    }

    private static func fileURL(for rawURI: String) -> URL? {
        let trimmedURI = rawURI.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedURI.isEmpty else {
            return nil
        }
        if let url = URL(string: trimmedURI), url.isFileURL {
            return url
        }
        if trimmedURI.hasPrefix("/") {
            return URL(fileURLWithPath: trimmedURI)
        }
        return nil
    }

    private static func fileSignature(for url: URL) -> FileSignature? {
        guard
            let attributes = try? FileManager.default.attributesOfItem(atPath: url.path),
            (attributes[.type] as? FileAttributeType) == .typeRegular
        else {
            return nil
        }
        let byteCount = (attributes[.size] as? NSNumber)?.uint64Value ?? 0
        let modificationDate = attributes[.modificationDate] as? Date ?? .distantPast
        let fileNumber = (attributes[.systemFileNumber] as? NSNumber)?.uint64Value ?? 0
        return FileSignature(
            path: url.path,
            byteCount: byteCount,
            modificationTimeBits: modificationDate.timeIntervalSince1970.bitPattern,
            fileNumber: fileNumber
        )
    }

    private static func boundedTargetPixelSize(_ size: CGSize) -> BroadcastStillImageTargetSize {
        broadcastStillImageTargetSize(
            width: Double(size.width),
            height: Double(size.height),
            pixelQuantum: targetPixelQuantum,
            maximumLongEdge: maximumOutputLongEdge,
            maximumPixelCount: maximumOutputPixelCount
        )
    }

    private static func downsampledImage(
        at url: URL,
        targetPixelSize: BroadcastStillImageTargetSize
    ) -> UIImage? {
        let sourceOptions = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithURL(url as CFURL, sourceOptions) else {
            return nil
        }
        guard let maxPixelSize = thumbnailMaxPixelSize(source: source, targetPixelSize: targetPixelSize) else {
            return nil
        }
        let thumbnailOptions: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
            kCGImageSourceShouldCacheImmediately: true
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbnailOptions as CFDictionary) else {
            return nil
        }
        return UIImage(cgImage: image, scale: 1, orientation: .up)
    }

    private static func thumbnailMaxPixelSize(
        source: CGImageSource,
        targetPixelSize: BroadcastStillImageTargetSize
    ) -> Int? {
        guard
            let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
            let storedWidth = (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.doubleValue,
            let storedHeight = (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.doubleValue,
            storedWidth > 0,
            storedHeight > 0
        else {
            return nil
        }
        let orientation = (properties[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1
        let swapsAxes = (5...8).contains(orientation)
        let sourceWidth = swapsAxes ? storedHeight : storedWidth
        let sourceHeight = swapsAxes ? storedWidth : storedHeight
        let aspectRatio = sourceWidth / sourceHeight
        let targetPixelCount = Double(targetPixelSize.width) * Double(targetPixelSize.height)
        let areaBoundedLongEdge = aspectRatio >= 1
            ? sqrt(targetPixelCount * aspectRatio)
            : sqrt(targetPixelCount / aspectRatio)
        let targetLongEdge = Double(max(targetPixelSize.width, targetPixelSize.height))
        return max(1, Int(min(areaBoundedLongEdge, targetLongEdge).rounded(.down)))
    }

    private static func decodedByteCount(for image: UIImage) -> Int {
        if let cgImage = image.cgImage {
            let fallbackBytesPerRow = cgImage.width <= Int.max / 4 ? cgImage.width * 4 : Int.max
            let bytesPerRow = max(cgImage.bytesPerRow, fallbackBytesPerRow)
            guard cgImage.height <= Int.max / max(bytesPerRow, 1) else {
                return Int.max
            }
            return bytesPerRow * cgImage.height
        }
        let width = max(1, Int((image.size.width * image.scale).rounded(.up)))
        let height = max(1, Int((image.size.height * image.scale).rounded(.up)))
        guard width <= Int.max / 4, height <= Int.max / (width * 4) else {
            return Int.max
        }
        return width * height * 4
    }
}
