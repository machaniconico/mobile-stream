import Foundation

final class BroadcastLive2DCubismBridgeAdapter: BroadcastLive2DCubismBridging {
    private let bridge: BroadcastLive2DCubismBridge

    init() throws {
        bridge = try Self.call { try BroadcastLive2DCubismBridge() }
    }

    func loadModel(moc3: Data, pose3JSON: Data?, textureCount: Int) throws -> [String] {
        try Self.call {
            try bridge.loadModel(withMoc3: moc3, pose3JSON: pose3JSON, textureCount: textureCount)
        }
    }

    func bindTexture(index: Int, premultipliedRGBA: Data, width: Int, height: Int) throws {
        try Self.call {
            try bridge.bindTexture(at: index, premultipliedRGBA: premultipliedRGBA, width: width, height: height)
        }
    }

    func render(width: Int, height: Int, parameterIDs: [String], values: [Float]) throws -> BroadcastLive2DCubismBridgeFrame {
        let bytes = values.withUnsafeBytes { Data($0) }
        let frame = try Self.call {
            try bridge.render(withWidth: width, height: height, parameterIds: parameterIDs, values: bytes)
        }
        return BroadcastLive2DCubismBridgeFrame(image: frame.image, visiblePixelCount: frame.visiblePixelCount)
    }

    private static func call<T>(_ operation: () throws -> T) throws -> T {
        do {
            return try operation()
        } catch {
            let description = error.localizedDescription
            switch description {
            case "invalid-input": throw BroadcastLive2DRenderError.invalidInput(description)
            case "memory-pressure": throw BroadcastLive2DRenderError.memoryPressure
            default: throw BroadcastLive2DRenderError.rendererState(description)
            }
        }
    }

    func unloadModel() {
        bridge.unloadModel()
    }

    func releaseResources() {
        bridge.releaseResources()
    }
}

extension BroadcastLive2DCubismBackendResolver {
    static let liveSdkStatus: BroadcastLive2DSdkStatus = BroadcastLive2DSdkStatus.normalized(
        compiledWithSdk: BroadcastLive2DCubismBridge.compiledWithSdk(),
        coreVersion: BroadcastLive2DCubismBridge.sdkCoreVersion(),
        fingerprint: BroadcastLive2DCubismBridge.sdkFingerprint(),
        mode: BroadcastLive2DCubismBridge.sdkMode(),
        releaseTrustVerified: BroadcastLive2DCubismBridge.sdkReleaseTrustVerified()
    )

    static func live(assetsRoot: URL) -> Self {
        return Self(
            sdk: liveSdkStatus, abiVersion: BroadcastLive2DCubismBridge.rendererAbiVersion(), assetsRoot: assetsRoot,
            decoder: BroadcastLive2DTextureDecoder(), makeBridge: { try BroadcastLive2DCubismBridgeAdapter() }
        )
    }
}
