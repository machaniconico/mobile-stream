import Foundation

struct Live2DLookAt: Equatable {
    let yaw: Double
    let pitch: Double
}

struct Live2DPoseFrame: Equatable {
    let status: String
    let confidence: Double
    let expression: String
    let parameters: [String: Double]
    let lookAt: Live2DLookAt
    let rejectedParameterCount: Int
}

struct Live2DModelGroups: Equatable {
    let eyeBlink: [String]
    let lipSync: [String]
}

struct Live2DParameterAssignment: Equatable {
    let id: String
    let value: Double
}

struct Live2DParameterAssignments: Equatable {
    let assignments: [Live2DParameterAssignment]
    let skippedUnknownCount: Int
}

enum BroadcastLive2DPoseContract {
    private static let leftEye = "ParamEyeLOpen"
    private static let rightEye = "ParamEyeROpen"
    private static let mouth = "ParamMouthOpenY"

    // Same order as the TS producer in src/domain/live2dRuntime.ts.
    private static let canonicalIds = [
        "ParamAngleX", "ParamAngleY", "ParamAngleZ", "ParamBodyAngleX", "ParamBodyAngleY",
        leftEye, rightEye, mouth, "ParamMouthForm", "ParamBreath", "ParamCheek"
    ]

    static func parse(_ json: String) -> Live2DPoseFrame? {
        guard let payload = parseObject(json) else { return nil }
        let rawParameters = payload["parameters"] as? [String: Any] ?? [:]
        let parameters = rawParameters.compactMapValues { finiteNumber($0) }
        let lookAt = payload["lookAt"] as? [String: Any]
        let expression: String
        switch payload["expression"] as? String {
        case "happy": expression = "happy"
        case "angry": expression = "angry"
        case "surprised": expression = "surprised"
        default: expression = "neutral"
        }
        return Live2DPoseFrame(
            status: (payload["status"] as? String) == "active" ? "active" : "idle",
            confidence: finiteNumber(payload["confidence"]) ?? 0,
            expression: expression,
            parameters: parameters,
            lookAt: Live2DLookAt(
                yaw: finiteNumber(lookAt?["yaw"]) ?? 0,
                pitch: finiteNumber(lookAt?["pitch"]) ?? 0
            ),
            rejectedParameterCount: rawParameters.count - parameters.count
        )
    }

    static func parseGroups(_ model3Json: String) -> Live2DModelGroups {
        let groups = parseObject(model3Json)?["Groups"] as? [Any] ?? []
        var eyeBlink: [String] = []
        var lipSync: [String] = []
        for case let entry as [String: Any] in groups {
            guard (entry["Target"] as? String) == "Parameter", let ids = entry["Ids"] as? [Any] else { continue }
            switch entry["Name"] as? String {
            case "EyeBlink": eyeBlink.append(contentsOf: ids.compactMap { $0 as? String })
            case "LipSync": lipSync.append(contentsOf: ids.compactMap { $0 as? String })
            default: break
            }
        }
        return Live2DModelGroups(eyeBlink: unique(eyeBlink), lipSync: unique(lipSync))
    }

    static func resolveAssignments(
        _ frame: Live2DPoseFrame,
        _ groups: Live2DModelGroups,
        modelParameterIds: Set<String>
    ) -> Live2DParameterAssignments {
        let direct = frame.parameters
        let left = direct[leftEye]
        let right = direct[rightEye]
        let blink = left.flatMap { left in right.map { min(left, $0) } }
        var fanOut: [String: Double] = [:]
        var fanOutOrder: [String] = []
        for id in groups.eyeBlink where direct[id] == nil && fanOut[id] == nil {
            let value = id == leftEye ? left : (id == rightEye ? right : blink)
            if let value {
                fanOut[id] = value
                fanOutOrder.append(id)
            }
        }
        if let mouthValue = direct[mouth] {
            for id in groups.lipSync where direct[id] == nil && fanOut[id] == nil {
                fanOut[id] = mouthValue
                fanOutOrder.append(id)
            }
        }

        let customOrder = direct.keys.sorted { $0.utf16.lexicographicallyPrecedes($1.utf16) }
        let orderedIds = unique(canonicalIds + fanOutOrder + customOrder)
        var assignments: [Live2DParameterAssignment] = []
        var skippedUnknownCount = 0
        for id in orderedIds {
            guard let value = direct[id] ?? fanOut[id] else { continue }
            if modelParameterIds.contains(id) {
                assignments.append(Live2DParameterAssignment(id: id, value: value))
            } else {
                skippedUnknownCount += 1
            }
        }
        return Live2DParameterAssignments(assignments: assignments, skippedUnknownCount: skippedUnknownCount)
    }

    private static func unique(_ ids: [String]) -> [String] {
        var seen = Set<String>()
        return ids.filter { seen.insert($0).inserted }
    }

    private static func finiteNumber(_ value: Any?) -> Double? {
        guard let number = value as? Double, number.isFinite else { return nil }
        return number
    }

    // Cover complete strings so number-like text and commas in keys or values stay intact.
    private static let jsonTokens = try! NSRegularExpression(
        pattern: #""(?:[^"\\]|\\.)*"|,[ \t\r\n]*(?=[}\]])|(?<=[\[: ,\t\r\n])-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?(?=[,}\] \t\r\n])"#
    )

    private static func parseObject(_ json: String) -> [String: Any]? {
        guard json.utf8.first(where: { ![0x20, 0x09, 0x0A, 0x0D].contains($0) }) == 0x7B else { return nil }
        // Normalize numbers to round-trip as Doubles. Foundation can reject long mantissas
        // and overflowed values, so represent the latter as null for parameter rejection.
        let normalized = NSMutableString(string: json)
        let original = json as NSString
        for match in jsonTokens.matches(in: json, range: NSRange(location: 0, length: original.length)).reversed() {
            let token = original.substring(with: match.range)
            if token.hasPrefix(",") { return nil }
            if let number = Double(token) {
                normalized.replaceCharacters(in: match.range, with: number.isFinite ? String(number) : "null")
            }
        }
        let object = try? JSONDecoder().decode([String: JSONValue].self, from: Data((normalized as String).utf8))
        return object?.mapValues(\.value)
    }

    private struct JSONValue: Decodable {
        let value: Any

        init(from decoder: Decoder) throws {
            let container = try decoder.singleValueContainer()
            if container.decodeNil() {
                value = NSNull()
            } else if let string = try? container.decode(String.self) {
                value = string
            } else if let number = try? container.decode(Double.self) {
                value = number
            } else if let boolean = try? container.decode(Bool.self) {
                value = boolean
            } else if let object = try? container.decode([String: JSONValue].self) {
                value = object.mapValues(\.value)
            } else {
                value = try container.decode([JSONValue].self).map(\.value)
            }
        }
    }
}
