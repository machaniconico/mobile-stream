import Foundation

final class BroadcastLive2DCubismBridgeAdapter: BroadcastLive2DCubismBridging {
    private let bridge: BroadcastLive2DCubismBridge

    init() throws {
        bridge = try BroadcastLive2DCubismBridge()
    }

    func loadModel(moc3: Data, pose3JSON: Data?, textureCount: Int) throws -> [String] {
        try bridge.loadModel(withMoc3: moc3, pose3JSON: pose3JSON, textureCount: textureCount)
    }

    func bindTexture(index: Int, premultipliedRGBA: Data, width: Int, height: Int) throws {
        try bridge.bindTexture(at: index, premultipliedRGBA: premultipliedRGBA, width: width, height: height)
    }

    func render(width: Int, height: Int, parameterIDs: [String], values: [Float]) throws -> BroadcastLive2DCubismBridgeFrame {
        let bytes = values.withUnsafeBytes { Data($0) }
        let frame = try bridge.render(withWidth: width, height: height, parameterIds: parameterIDs, values: bytes)
        return BroadcastLive2DCubismBridgeFrame(image: frame.image, visiblePixelCount: frame.visiblePixelCount)
    }

    func unloadModel() {
        bridge.unloadModel()
    }

    func releaseResources() {
        bridge.releaseResources()
    }
}

extension BroadcastLive2DCubismBackendResolver {
    static func live(assetsRoot: URL) -> Self {
        let sdk = BroadcastLive2DSdkStatus.normalized(
            compiledWithSdk: BroadcastLive2DCubismBridge.compiledWithSdk(),
            coreVersion: BroadcastLive2DCubismBridge.sdkCoreVersion(),
            fingerprint: BroadcastLive2DCubismBridge.sdkFingerprint(),
            mode: BroadcastLive2DCubismBridge.sdkMode(),
            releaseTrustVerified: BroadcastLive2DCubismBridge.sdkReleaseTrustVerified()
        )
        return Self(
            sdk: sdk, abiVersion: BroadcastLive2DCubismBridge.rendererAbiVersion(), assetsRoot: assetsRoot,
            decoder: BroadcastLive2DTextureDecoder(), makeBridge: { try BroadcastLive2DCubismBridgeAdapter() }
        )
    }
}
