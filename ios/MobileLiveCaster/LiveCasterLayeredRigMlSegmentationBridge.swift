import Foundation

protocol LiveCasterLayeredRigMlModelRunner {
    func predict(_ request: LiveCasterLayeredRigMlSegmentationBridge.Request) throws
        -> LiveCasterLayeredRigMlSegmentationBridge.Prior
}

struct LiveCasterLayeredRigMlSegmentationBridge {
    enum Failure: String, Error {
        case invalidRequest = "ml_invalid_request"
        case modelNotProvisioned = "ml_model_not_provisioned"
        case inferenceFailed = "ml_inference_failed"
    }

    struct Manifest: Decodable {
        let platform: String
        let format: String
        let version: String
        let modelId: String
        let sha256: String
        let maxBytes: Int
        let inputWidth: Int
        let inputHeight: Int
        let preprocessingVersion: String
        let labelSchemaVersion: String
        let deliverySource: String
        let computeUnits: String?
        let minOsVersion: String?

        private enum CodingKeys: String, CodingKey {
            case platform, format, version, modelId, sha256, maxBytes, inputWidth, inputHeight
            case preprocessingVersion, labelSchemaVersion, deliverySource, computeUnits, minOsVersion
        }

        init(from decoder: Decoder) throws {
            let fields = try decoder.container(keyedBy: CodingKeys.self)
            platform = try fields.decode(String.self, forKey: .platform)
            format = try fields.decode(String.self, forKey: .format)
            version = try fields.decode(String.self, forKey: .version)
            modelId = try fields.decode(String.self, forKey: .modelId)
            sha256 = try fields.decode(String.self, forKey: .sha256)
            maxBytes = try fields.decode(Int.self, forKey: .maxBytes)
            inputWidth = try fields.decode(Int.self, forKey: .inputWidth)
            inputHeight = try fields.decode(Int.self, forKey: .inputHeight)
            preprocessingVersion = try fields.decode(String.self, forKey: .preprocessingVersion)
            labelSchemaVersion = try fields.decode(String.self, forKey: .labelSchemaVersion)
            deliverySource = try fields.decode(String.self, forKey: .deliverySource)
            computeUnits = try fields.decodeWhenPresent(String.self, forKey: .computeUnits)
            minOsVersion = try fields.decodeWhenPresent(String.self, forKey: .minOsVersion)
        }

        fileprivate var isValid: Bool {
            platform == "ios" && format == "coreml-mlpackage" &&
                Self.boundedText(version, length: 64) &&
                Self.boundedText(preprocessingVersion, length: 32) &&
                Self.boundedText(labelSchemaVersion, length: 32) &&
                modelId.range(of: #"\A[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}\z"#, options: .regularExpression) != nil &&
                !modelId.contains("..") &&
                sha256.range(of: #"\A[0-9a-f]{64}\z"#, options: .regularExpression) != nil &&
                (1...15 * 1024 * 1024).contains(maxBytes) &&
                (1...1024).contains(inputWidth) && (1...1024).contains(inputHeight) &&
                ["on-demand-asset-pack", "verified-https-cache"].contains(deliverySource) &&
                (computeUnits.map { ["cpuAndNeuralEngine", "all", "cpuOnly"].contains($0) } ?? true) &&
                (minOsVersion.map {
                    $0.range(of: #"\A[0-9]+(?:\.[0-9]+){1,2}\z"#, options: .regularExpression) != nil
                } ?? true)
        }

        private static func boundedText(_ text: String, length: Int) -> Bool {
            text.utf16.count <= length && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
                !text.unicodeScalars.contains { $0.value < 0x20 || (0x7f...0x9f).contains($0.value) }
        }
    }

    struct Request: Decodable {
        let width: Int
        let height: Int
        let nativeImageHandle: String?
        let rgbaBase64: String?
        let manifest: Manifest
        let timeoutMs: Int
        let operationGeneration: Double?

        private enum CodingKeys: String, CodingKey {
            case width, height, nativeImageHandle, rgbaBase64, manifest, timeoutMs, operationGeneration
        }

        init(from decoder: Decoder) throws {
            let fields = try decoder.container(keyedBy: CodingKeys.self)
            width = try fields.decode(Int.self, forKey: .width)
            height = try fields.decode(Int.self, forKey: .height)
            nativeImageHandle = try fields.decodeWhenPresent(String.self, forKey: .nativeImageHandle)
            rgbaBase64 = try fields.decodeWhenPresent(String.self, forKey: .rgbaBase64)
            manifest = try fields.decode(Manifest.self, forKey: .manifest)
            timeoutMs = try fields.decode(Int.self, forKey: .timeoutMs)
            operationGeneration = try fields.decodeWhenPresent(Double.self, forKey: .operationGeneration)
        }

        fileprivate var isValid: Bool {
            (1...4096).contains(width) && (1...4096).contains(height) && width * height <= 8_388_608 &&
                (1...60_000).contains(timeoutMs) && manifest.isValid &&
                [nativeImageHandle, rgbaBase64].compactMap { $0 }.contains {
                    !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                }
        }
    }

    struct Prior: Encodable {
        enum Space: String, Encodable {
            case source
            case canvas
        }

        let space: Space
        let width: Int
        let height: Int
        let foregroundProbBase64: Data
        let partLabelsBase64: Data?
        let backend = "ios-coreml"
        let inferenceMs: Double
        let peakMemoryDeltaBytes: Double?

        fileprivate func isValid(for request: Request) -> Bool {
            let validSize = space == .source ? width == request.width && height == request.height :
                width == 768 && height == 768
            guard validSize, inferenceMs.isFinite, inferenceMs >= 0,
                  peakMemoryDeltaBytes.map({ $0.isFinite && $0 >= 0 }) ?? true else { return false }

            let pixels = width * height
            return foregroundProbBase64.count == pixels && (partLabelsBase64.map { labels in
                labels.count == pixels && labels.allSatisfy { $0 <= 20 || $0 == 255 }
            } ?? true)
        }
    }

    private let runner: any LiveCasterLayeredRigMlModelRunner

    init(runner: (any LiveCasterLayeredRigMlModelRunner)? = nil) {
        self.runner = runner ?? UnprovisionedLayeredRigMlModelRunner()
    }

    func predictForegroundPrior(_ requestJson: String) throws -> String {
        guard let request = try? JSONDecoder().decode(Request.self, from: Data(requestJson.utf8)),
              request.isValid else { throw Failure.invalidRequest }

        do {
            let prior = try runner.predict(request)
            guard prior.isValid(for: request) else { throw Failure.inferenceFailed }
            return String(decoding: try JSONEncoder().encode(prior), as: UTF8.self)
        } catch Failure.modelNotProvisioned {
            throw Failure.modelNotProvisioned
        } catch {
            throw Failure.inferenceFailed
        }
    }
}

private struct UnprovisionedLayeredRigMlModelRunner: LiveCasterLayeredRigMlModelRunner {
    func predict(_ request: LiveCasterLayeredRigMlSegmentationBridge.Request) throws
        -> LiveCasterLayeredRigMlSegmentationBridge.Prior {
        throw LiveCasterLayeredRigMlSegmentationBridge.Failure.modelNotProvisioned
    }
}

private extension KeyedDecodingContainer {
    func decodeWhenPresent<T: Decodable>(_ type: T.Type, forKey key: Key) throws -> T? {
        try contains(key) ? decode(type, forKey: key) : nil
    }
}
