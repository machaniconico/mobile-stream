import CoreGraphics
import Foundation

struct BroadcastLive2DCubismBridgeFrame {
    let image: CGImage
    let visiblePixelCount: Int
}

protocol BroadcastLive2DCubismBridging: AnyObject {
    func loadModel(moc3: Data, pose3JSON: Data?, textureCount: Int) throws -> [String]
    func bindTexture(index: Int, premultipliedRGBA: Data, width: Int, height: Int) throws
    func render(width: Int, height: Int, parameterIDs: [String], values: [Float]) throws -> BroadcastLive2DCubismBridgeFrame
    func unloadModel()
    func releaseResources()
}

// The render coordinator owns this backend and calls it on its serial executor.
final class BroadcastLive2DCubismBackend: BroadcastLive2DRenderBackend {
    private struct LoadedModel {
        let uri: String
        let parameterIDs: Set<String>
        let groups: Live2DModelGroups
    }

    private let bridge: BroadcastLive2DCubismBridging
    private let decoder: BroadcastLive2DTextureDecoding
    private let reader: BroadcastLive2DPackageReader
    private let policy: BroadcastLive2DMemoryPolicy
    private let availableMemoryBytes: () -> UInt64
    private var model: LoadedModel?
    private var destroyed = false

    init(
        bridge: BroadcastLive2DCubismBridging,
        decoder: BroadcastLive2DTextureDecoding,
        assetsRoot: URL,
        policy: BroadcastLive2DMemoryPolicy,
        availableMemoryBytes: @escaping () -> UInt64
    ) {
        self.bridge = bridge
        self.decoder = decoder
        self.reader = BroadcastLive2DPackageReader(assetsRoot: assetsRoot, policy: policy)
        self.policy = policy
        self.availableMemoryBytes = availableMemoryBytes
    }

    func render(_ request: BroadcastLive2DRenderRequest) throws -> BroadcastLive2DRenderOutcome {
        guard !destroyed else { throw BroadcastLive2DRenderError.rendererState("renderer released") }
        guard (1...2048).contains(request.width), (1...2048).contains(request.height) else {
            throw BroadcastLive2DRenderError.invalidInput("render size")
        }

        let poseJSON = request.poseJSON.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let pose = BroadcastLive2DPoseContract.parse(poseJSON.isEmpty ? "{}" : poseJSON) else {
            throw BroadcastLive2DRenderError.invalidInput("pose JSON")
        }
        let active = try modelFor(uri: request.modelURI)
        let assignments = BroadcastLive2DPoseContract.resolveAssignments(
            pose, active.groups, modelParameterIds: active.parameterIDs
        ).assignments
        let floatLimit = Double(Float.greatestFiniteMagnitude)
        let values = assignments.map { Float(min(floatLimit, max(-floatLimit, $0.value))) }

        let frame = try bridge.render(
            width: request.width, height: request.height, parameterIDs: assignments.map(\.id), values: values
        )
        guard frame.image.width == request.width, frame.image.height == request.height,
              (1...(request.width * request.height)).contains(frame.visiblePixelCount) else {
            throw BroadcastLive2DRenderError.rendererState("invalid native frame")
        }
        return BroadcastLive2DRenderOutcome(
            image: frame.image, visiblePixelCount: frame.visiblePixelCount, appliedParameterCount: assignments.count
        )
    }

    func destroy() {
        guard !destroyed else { return }
        destroyed = true
        model = nil
        bridge.releaseResources()
    }

    private func modelFor(uri: String) throws -> LoadedModel {
        if let model {
            if model.uri == uri { return model }
            self.model = nil
            bridge.unloadModel()
        }

        let package = try reader.read(reader.parse(modelURI: uri))
        let bounds = try package.textures.map(decoder.bounds(of:))
        let available = availableMemoryBytes()
        let mocBytes = UInt64(package.moc.count)
        let baseCost = policy.estimatedCostBytes(mocBytes: mocBytes, decodedTextureBytes: 0)
        guard policy.admits(estimatedCostBytes: baseCost, availableBytes: available) else {
            throw BroadcastLive2DRenderError.memoryPressure
        }
        let budget = available == 0 ? UInt64.max : available - policy.reserveBytes - baseCost
        let plan = try policy.planTextures(bounds: bounds, budgetBytes: budget)
        let cost = policy.estimatedCostBytes(mocBytes: mocBytes, decodedTextureBytes: plan.totalDecodedBytes)
        guard policy.admits(estimatedCostBytes: cost, availableBytes: available) else {
            throw BroadcastLive2DRenderError.memoryPressure
        }

        do {
            let ids = try bridge.loadModel(
                moc3: package.moc, pose3JSON: package.pose3, textureCount: package.textures.count
            )
            for (index, data) in package.textures.enumerated() {
                let texture = try decoder.decode(data, sampleSize: plan.sampleSize)
                try bridge.bindTexture(
                    index: index, premultipliedRGBA: texture.premultipliedRGBA,
                    width: texture.width, height: texture.height
                )
            }
            let loaded = LoadedModel(uri: uri, parameterIDs: Set(ids), groups: package.groups)
            model = loaded
            return loaded
        } catch {
            bridge.unloadModel()
            throw error
        }
    }
}

struct BroadcastLive2DCubismBackendResolver: BroadcastLive2DBackendResolving {
    let sdk: BroadcastLive2DSdkStatus
    let abiVersion: Int
    let assetsRoot: URL
    let decoder: BroadcastLive2DTextureDecoding
    let makeBridge: () throws -> BroadcastLive2DCubismBridging

    func factory(forModelURI modelURI: String) -> BroadcastLive2DRenderBackendFactory? {
        guard sdk.available, abiVersion == 1, BroadcastLive2DPackageReader.modelPath(for: modelURI) != nil else {
            return nil
        }
        return Factory(resolver: self)
    }

    private struct Factory: BroadcastLive2DRenderBackendFactory {
        let backendName = BroadcastLive2DRenderBackendNames.cubismMetal
        let resolver: BroadcastLive2DCubismBackendResolver

        func create() throws -> BroadcastLive2DRenderBackend {
            try BroadcastLive2DCubismBackend(
                bridge: resolver.makeBridge(), decoder: resolver.decoder, assetsRoot: resolver.assetsRoot,
                policy: .init(), availableMemoryBytes: BroadcastLive2DRendererEnvironment.live.availableMemoryBytes
            )
        }
    }
}
