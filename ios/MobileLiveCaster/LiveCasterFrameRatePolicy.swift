enum LiveCasterFrameRatePolicy {
    static let supportedValues: Set<Int> = [24, 25, 30, 50, 60]
    static let defaultValue = 30
    static let maximumKeyFrameIntervalSeconds = 2.0

    static func supports(_ value: Int) -> Bool {
        supportedValues.contains(value)
    }

    static func resolveStoredValue(_ rawValue: String?) -> Int? {
        guard let rawValue else {
            return defaultValue
        }
        guard let value = Int(rawValue), supports(value) else {
            return nil
        }
        return value
    }
}
