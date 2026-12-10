import CoreGraphics
import Foundation

struct BroadcastLive2DSourceReference: Equatable {
    let id: String
    let modelURI: String
}

struct BroadcastLive2DScenePayload: Equatable {
    let modelURI: String
    let poseJSON: String

    static func parse(_ payload: [String: Any]) -> BroadcastLive2DScenePayload? {
        guard let modelURI = (payload["modelJsonUri"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
              !modelURI.isEmpty else {
            return nil
        }
        let poseJSON = (payload["live2dRuntimePoseJson"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        return BroadcastLive2DScenePayload(modelURI: modelURI, poseJSON: poseJSON ?? "")
    }
}

struct BroadcastLive2DRenderRequest: Equatable {
    let sourceID: String
    let modelURI: String
    let poseJSON: String
    let width: Int
    let height: Int
}

struct BroadcastLive2DRenderOutcome {
    let image: CGImage
    let visiblePixelCount: Int
    let appliedParameterCount: Int
}

protocol BroadcastLive2DRenderBackend: AnyObject {
    func render(_ request: BroadcastLive2DRenderRequest) throws -> BroadcastLive2DRenderOutcome
    func destroy()
}

protocol BroadcastLive2DRenderBackendFactory {
    var backendName: String { get }
    func create() throws -> BroadcastLive2DRenderBackend
}

// Called without a lock from both the pipeline queue and summary reads, possibly at the same time.
// Implementations must be stateless or thread-safe.
protocol BroadcastLive2DBackendResolving {
    func factory(forModelURI modelURI: String) -> BroadcastLive2DRenderBackendFactory?
}

enum BroadcastLive2DRenderBackendNames {
    static let cubismMetal = "cubism-native-metal"
    static let cubismMetalBinding = "cubism-native-metal-binding"
}

enum BroadcastLive2DRenderError: Error, Equatable {
    case invalidInput(String)
    case modelNotFound
    case modelIO
    case assetAccess
    case memoryPressure
    case rendererState(String)

    static func failureCode(for error: Error) -> String {
        guard let error = error as? Self else { return "render-failure" }
        switch error {
        case .invalidInput: return "invalid-input"
        case .modelNotFound: return "model-not-found"
        case .modelIO: return "model-io"
        case .assetAccess: return "asset-access"
        case .memoryPressure: return "memory-pressure"
        case .rendererState: return "renderer-state"
        }
    }
}
