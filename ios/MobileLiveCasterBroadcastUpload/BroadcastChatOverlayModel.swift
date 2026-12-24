import Foundation

struct BroadcastChatOverlayMessage: Equatable {
    let id: String
    let author: String
    let body: String
    let source: String
    let pinned: Bool
    let kind: String
    let arrivedAtMs: Double
    let amountLabel: String
    let badgeLabel: String
    let platformLabel: String
    let pinnedLabel: String
}
struct BroadcastChatOverlayModel: Equatable {
    let stylePreset: String
    let showPlatformBadge: Bool
    let showBadges: Bool
    let highlightPinned: Bool
    let entryAnimation: String
    let entryDurationMs: Double
    let accentColorHex: String
    let showAuthor: Bool
    let maxMessages: Int
    let fontSize: Double
    let messages: [BroadcastChatOverlayMessage]
    var isLegacyEquivalent: Bool {
        stylePreset == "classic" && !showPlatformBadge && !showBadges &&
            entryAnimation == "none" && !(highlightPinned && messages.contains { $0.pinned })
    }
}
struct BroadcastChatOverlayEntryState: Equatable {
    let progress: Double
    let opacity: Double
    let translateY: Double
    let scale: Double
}
struct BroadcastChatOverlayRowLayout: Equatable {
    let top: Double
    let left: Double
    let width: Double
    let height: Double
}

struct BroadcastChatPreset {
    let accent: String
    let background: String
    let opacity: Double
    let height: Double
    let gap: Double
    let radius: Double
    let bar: Bool

    static let classic = Self(accent: "#2dd4bf", background: "#000000", opacity: 0,
                              height: 1.22, gap: 0, radius: 0.18, bar: false)
    static let presets = [
        "classic": classic,
        "card": Self(accent: "#38bdf8", background: "#0f172a", opacity: 0.72,
                     height: 1.5, gap: 0.16, radius: 0.28, bar: true),
        "bubble": Self(accent: "#a78bfa", background: "#1e293b", opacity: 0.86,
                       height: 1.6, gap: 0.2, radius: 0.8, bar: false),
        "neon": Self(accent: "#22d3ee", background: "#0b1020", opacity: 0.55,
                     height: 1.5, gap: 0.16, radius: 0.2, bar: true)
    ]
    static let roles = ["highlight": "#f59e0b", "membership": "#22c55e", "moderator": "#3b82f6"]
}

enum BroadcastChatOverlayParser {
    // JSONSerialization bridges both numbers and booleans to NSNumber.
    private static func number(_ value: Any?, _ fallback: Double) -> Double {
        guard let n = value as? NSNumber, String(cString: n.objCType) != "c",
              n.doubleValue.isFinite else { return fallback }
        return n.doubleValue
    }

    private static func isBoolean(_ value: Any?) -> Bool {
        guard let n = value as? NSNumber else { return false }
        return String(cString: n.objCType) == "c"
    }

    private static func flag(_ value: Any?, _ fallback: Bool = false) -> Bool {
        guard let n = value as? NSNumber, isBoolean(n) else { return fallback }
        return n.boolValue
    }

    static func parse(payload: [String: Any]) -> BroadcastChatOverlayModel? {
        guard number(payload["chatSchemaVersion"], 1) == 2,
              let raw = payload["messagesJson"] as? String, raw.utf8.count <= 1_048_576,
              let array = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [Any] else { return nil }
        let limit = Int(min(8, max(1, number(payload["maxMessages"], 4))).rounded())
        var messages: [BroadcastChatOverlayMessage] = []
        for case let item as [String: Any] in array {
            guard item["author"] is String, item["body"] is String else { continue }
            func text(_ key: String, _ cap: Int = 16) -> String {
                String(((item[key] as? String) ?? "").unicodeScalars.prefix(cap))
            }
            let kind = item["kind"] as? String ?? ""
            // Discard tracking and amount metadata when both tracking inputs are malformed.
            let invalidPin = item["pinned"] != nil && !isBoolean(item["pinned"])
            let invalidTime = item["arrivedAtMs"] != nil && !number(item["arrivedAtMs"], .nan).isFinite
            let damaged = invalidPin && invalidTime
            messages.append(BroadcastChatOverlayMessage(
                id: damaged ? "" : text("id", 64), author: text("author", 48), body: text("body", 240),
                source: text("source", 24), pinned: flag(item["pinned"]),
                kind: BroadcastChatPreset.roles[kind] == nil ? "normal" : kind,
                arrivedAtMs: max(0, number(item["arrivedAtMs"], 0)), amountLabel: damaged ? "" : text("amountLabel"),
                badgeLabel: text("badgeLabel"), platformLabel: text("platformLabel"), pinnedLabel: text("pinnedLabel")
            ))
            if messages.count == limit { break }
        }
        guard !messages.isEmpty else { return nil }
        let name = payload["stylePreset"] as? String ?? ""
        let preset = BroadcastChatPreset.presets[name]
        let animation = payload["entryAnimation"] as? String ?? ""
        let color = payload["accentColor"] as? String ?? ""
        let validColor = color.utf8.count == 7 && color.first == "#" && color.dropFirst().allSatisfy { $0.isHexDigit }
        return BroadcastChatOverlayModel(
            stylePreset: preset == nil ? "classic" : name,
            showPlatformBadge: flag(payload["showPlatformBadge"]), showBadges: flag(payload["showBadges"]),
            highlightPinned: flag(payload["highlightPinned"], true),
            entryAnimation: ["fade", "slide-up", "pop"].contains(animation) ? animation : "none",
            entryDurationMs: min(1200, max(80, number(payload["entryDurationMs"], 280))).rounded(),
            accentColorHex: validColor ? color : (preset ?? .classic).accent,
            showAuthor: flag(payload["showAuthor"], true), maxMessages: limit,
            fontSize: min(120, max(10, number(payload["fontSize"], 34))), messages: messages
        )
    }
}

enum BroadcastChatOverlayEntryAnimation {
    static func evaluate(animation: String, elapsedMs: Double, durationMs: Double) -> BroadcastChatOverlayEntryState {
        guard elapsedMs.isFinite, durationMs.isFinite, elapsedMs >= 0, elapsedMs < durationMs,
              ["fade", "slide-up", "pop"].contains(animation) else {
            return .init(progress: 1, opacity: 1, translateY: 0, scale: 1)
        }
        let p = elapsedMs / durationMs
        let q = p - 1
        let e = 1 + q * q * q
        let b = 1 + 2.70158 * q * q * q + 1.70158 * q * q
        return .init(progress: p, opacity: e, translateY: animation == "slide-up" ? 1 - e : 0,
                     scale: animation == "pop" ? 0.8 + 0.2 * b : 1)
    }
}

enum BroadcastChatOverlayArrivalTracker {
    static let graceMs: Double = 3000

    static func trackingKey(_ message: BroadcastChatOverlayMessage) -> String {
        message.pinned && !message.id.isEmpty ? message.id + "#pin" : message.id
    }

    static func observe(previous: [String: Double], messages: [BroadcastChatOverlayMessage],
                        nowMs: Double) -> [String: Double] {
        var next: [String: Double] = [:]
        for message in messages where !message.id.isEmpty {
            let key = trackingKey(message)
            let recent = message.arrivedAtMs > 0 && (0...graceMs).contains(nowMs - message.arrivedAtMs)
            next[key] = previous[key] ?? (recent ? nowMs : 0)
        }
        return next
    }
}

enum BroadcastChatOverlayLayout {
    static func rows(boxWidth: Double, boxHeight: Double, padding: Double, fontSize: Double,
                     stylePreset: String, requestedRows: Int) -> [BroadcastChatOverlayRowLayout] {
        guard requestedRows > 0 else { return [] }
        let preset = BroadcastChatPreset.presets[stylePreset] ?? .classic
        let height = (fontSize * preset.height).rounded()
        let gap = (fontSize * preset.gap).rounded()
        let fit = floor((boxHeight - 2 * padding + gap) / (height + gap))
        let count = Int(min(Double(requestedRows), max(1, fit)))
        let top = boxHeight - padding - Double(count) * (height + gap) + gap
        return (0..<count).map { index in
            .init(top: top + Double(index) * (height + gap), left: padding,
                  width: boxWidth - 2 * padding, height: height)
        }
    }
}
