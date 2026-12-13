import CryptoKit
import Foundation

// Shared by the host app and the Broadcast Upload Extension (PR 5 SPEC §3.1). This is the single source of truth
// for the layered-rig package id / hash patterns, the pose keys, and the active-rig selection rule (INV-14).

struct BroadcastLayeredRigBinding: Equatable {
    let packageID: String
    let packageHash: String?
}

struct BroadcastLayeredRigPoseValues: Equatable {
    var headYaw: Double
    var headPitch: Double
    var headRoll: Double
    var mouthOpen: Double
    var blinkL: Double
    var blinkR: Double
    var breathing: Double

    static let neutral = BroadcastLayeredRigPoseValues(
        headYaw: 0, headPitch: 0, headRoll: 0, mouthOpen: 0, blinkL: 0, blinkR: 0, breathing: 0
    )

    func scaled(by factor: Double) -> BroadcastLayeredRigPoseValues {
        BroadcastLayeredRigPoseValues(
            headYaw: headYaw * factor,
            headPitch: headPitch * factor,
            headRoll: headRoll * factor,
            mouthOpen: mouthOpen * factor,
            blinkL: blinkL * factor,
            blinkR: blinkR * factor,
            breathing: breathing * factor
        )
    }
}

enum BroadcastLayeredRigSourceParse: Equatable {
    case valid(binding: BroadcastLayeredRigBinding, pose: BroadcastLayeredRigPoseValues, invalidPoseFields: [String])
    case invalid(code: String)
}

enum BroadcastLayeredRigSourcePayload {
    static let kind = "layered-rig"
    static let poseKeys = ["headYaw", "headPitch", "headRoll", "mouthOpen", "blink", "blinkL", "blinkR", "breathing"]
    static let packageIDPattern = "^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$"
    static let packageHashPattern = "^[0-9a-f]{64}$"
    static let packageDirectoryError = "E_RIG_PAYLOAD_PACKAGE_DIR"
    static let packageHashError = "E_RIG_PAYLOAD_PACKAGE_HASH"

    private static let maximumPackageIDLength = 96
    private static let packageHashLength = 64

    private static func isASCIIAlphanumeric(_ byte: UInt8) -> Bool {
        (byte >= 0x30 && byte <= 0x39) || (byte >= 0x41 && byte <= 0x5A) || (byte >= 0x61 && byte <= 0x7A)
    }

    /// Byte-level ASCII check; never consults Unicode character classes.
    static func isValidPackageID(_ value: String) -> Bool {
        let bytes = Array(value.utf8)
        guard let first = bytes.first, bytes.count <= maximumPackageIDLength, isASCIIAlphanumeric(first) else {
            return false
        }
        for byte in bytes.dropFirst() where !(isASCIIAlphanumeric(byte) || byte == 0x5F || byte == 0x2D) {
            return false
        }
        return true
    }

    static func isValidPackageHash(_ value: String) -> Bool {
        let bytes = Array(value.utf8)
        guard bytes.count == packageHashLength else { return false }
        return bytes.allSatisfy { ($0 >= 0x30 && $0 <= 0x39) || ($0 >= 0x61 && $0 <= 0x66) }
    }

    /// A pose number is an `NSNumber` that is not a boolean and is finite as a `Double`.
    static func poseNumber(_ value: Any?) -> Double? {
        guard let value, !(value is NSNull), let number = value as? NSNumber else { return nil }
        if CFGetTypeID(number) == CFBooleanGetTypeID() { return nil }
        let double = number.doubleValue
        return double.isFinite ? double : nil
    }

    private static func clamp(_ value: Double, _ lower: Double, _ upper: Double) -> Double {
        min(upper, max(lower, value))
    }

    static func parsePose(_ dictionary: [String: Any]) -> (pose: BroadcastLayeredRigPoseValues, invalidPoseFields: [String]) {
        var values: [String: Double] = [:]
        var invalid: [String] = []
        for key in poseKeys {
            guard let raw = dictionary[key] else { continue }
            if let number = poseNumber(raw) {
                values[key] = number
            } else {
                invalid.append(key)
            }
        }
        let common = values["blink"]
        let pose = BroadcastLayeredRigPoseValues(
            headYaw: clamp(values["headYaw"] ?? 0, -1, 1),
            headPitch: clamp(values["headPitch"] ?? 0, -1, 1),
            headRoll: clamp(values["headRoll"] ?? 0, -1, 1),
            mouthOpen: clamp(values["mouthOpen"] ?? 0, 0, 1),
            blinkL: clamp(values["blinkL"] ?? common ?? 0, 0, 1),
            blinkR: clamp(values["blinkR"] ?? common ?? 0, 0, 1),
            breathing: clamp(values["breathing"] ?? 0, 0, 1)
        )
        return (pose, invalid)
    }

    static func parse(_ payload: [String: Any]) -> BroadcastLayeredRigSourceParse {
        guard let directory = payload["packageDirectory"] as? String, isValidPackageID(directory) else {
            return .invalid(code: packageDirectoryError)
        }
        var packageHash: String?
        if let rawHash = payload["packageHash"] {
            guard let hash = rawHash as? String, isValidPackageHash(hash) else {
                return .invalid(code: packageHashError)
            }
            packageHash = hash
        }
        let parsed = parsePose(payload)
        return .valid(
            binding: BroadcastLayeredRigBinding(packageID: directory, packageHash: packageHash),
            pose: parsed.pose,
            invalidPoseFields: parsed.invalidPoseFields
        )
    }
}

enum BroadcastLayeredRigPackageReferencePolicy {
    static let rootDirectoryName = "layered-rig-packages"

    static func packagesRoot(sceneAssetsDirectory: URL) -> URL {
        sceneAssetsDirectory.appendingPathComponent(rootDirectoryName, isDirectory: true)
    }

    /// Lexical resolution only; performs no I/O.
    static func resolve(packageID: String, packagesRoot: URL) -> URL? {
        guard BroadcastLayeredRigSourcePayload.isValidPackageID(packageID) else { return nil }
        return packagesRoot.appendingPathComponent(packageID, isDirectory: true)
    }
}

struct BroadcastLayeredRigNodeRef {
    let index: Int
    let id: String
    let kind: String
    let order: Int
}

struct BroadcastLayeredRigSelection: Equatable {
    let activeIndex: Int?
    let activeID: String?
    let sourceCount: Int
    let ignoredSourceCount: Int
}

enum BroadcastLayeredRigSceneSelection {
    private static let anonymousPoseSourceIDPrefix = "rig-id-anon:"
    private static let hashedPoseSourceIDPrefix = "rig-id-sha256:"

    static func renderNodeID(_ value: Any?, index: Int) -> String {
        (value as? String) ?? "node-\(index)"
    }

    static func poseSourceID(rawID: Any?, index: Int) -> String {
        guard let nodeID = rawID as? String, !nodeID.isEmpty else {
            return anonymousPoseSourceIDPrefix + String(index)
        }
        if nodeID.count > BroadcastLayeredRigPoseChannel.maximumIdentifierLength
            || nodeID.utf8.starts(with: anonymousPoseSourceIDPrefix.utf8)
            || nodeID.utf8.starts(with: hashedPoseSourceIDPrefix.utf8) {
            let digest = SHA256.hash(data: Data(nodeID.utf8))
            return hashedPoseSourceIDPrefix + digest.map { String(format: "%02x", $0) }.joined()
        }
        return nodeID
    }

    /// Preserve the compositor's NSNumber conversion for existing render graphs.
    static func renderNodeOrder(_ value: Any?, fallback: Int) -> Int {
        (value as? NSNumber)?.intValue ?? fallback
    }

    static func select(_ nodes: [BroadcastLayeredRigNodeRef]) -> BroadcastLayeredRigSelection {
        let primaryScreenOrder = nodes.filter { $0.kind == "screen" }.map(\.order).min()
        let overlay = nodes.filter { node in
            guard let primaryScreenOrder else { return true }
            return node.order > primaryScreenOrder
        }
        let rigs = overlay
            .sorted { ($0.order, $0.index) < ($1.order, $1.index) }
            .filter { $0.kind == BroadcastLayeredRigSourcePayload.kind }
        let active = rigs.first
        return BroadcastLayeredRigSelection(
            activeIndex: active?.index,
            activeID: active?.id,
            sourceCount: rigs.count,
            ignoredSourceCount: max(0, rigs.count - 1)
        )
    }
}
