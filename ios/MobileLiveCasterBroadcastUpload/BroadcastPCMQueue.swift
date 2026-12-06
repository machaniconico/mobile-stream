struct BroadcastPCMQueue {
    private var storage: [Float]
    private var head = 0
    private(set) var count = 0

    init(initialCapacity: Int = 4096) {
        precondition(initialCapacity > 0)
        storage = [Float](repeating: 0, count: initialCapacity)
    }

    mutating func append(contentsOf samples: [Float]) {
        guard !samples.isEmpty else {
            return
        }
        precondition(samples.count <= Int.max - count)
        ensureCapacity(count + samples.count)

        let tail = (head + count) % storage.count
        let firstSampleCount = min(samples.count, storage.count - tail)
        storage.replaceSubrange(
            tail..<(tail + firstSampleCount),
            with: samples.prefix(firstSampleCount)
        )

        let remainingSampleCount = samples.count - firstSampleCount
        if remainingSampleCount > 0 {
            storage.replaceSubrange(
                0..<remainingSampleCount,
                with: samples.suffix(remainingSampleCount)
            )
        }
        count += samples.count
    }

    mutating func dequeue(sampleCount: Int) -> [Float] {
        precondition(sampleCount >= 0)
        guard sampleCount > 0 else {
            return []
        }

        var output = [Float](repeating: 0, count: sampleCount)
        let copiedSampleCount = min(sampleCount, count)
        guard copiedSampleCount > 0 else {
            return output
        }

        let firstSampleCount = min(copiedSampleCount, storage.count - head)
        output.replaceSubrange(
            0..<firstSampleCount,
            with: storage[head..<(head + firstSampleCount)]
        )

        let remainingSampleCount = copiedSampleCount - firstSampleCount
        if remainingSampleCount > 0 {
            output.replaceSubrange(
                firstSampleCount..<(firstSampleCount + remainingSampleCount),
                with: storage[0..<remainingSampleCount]
            )
        }

        head = (head + copiedSampleCount) % storage.count
        count -= copiedSampleCount
        if count == 0 {
            head = 0
        }
        return output
    }

    mutating func removeAll(keepingCapacity: Bool) {
        head = 0
        count = 0
        if !keepingCapacity {
            storage.removeAll(keepingCapacity: false)
        }
    }

    private mutating func ensureCapacity(_ requiredCapacity: Int) {
        guard requiredCapacity > storage.count else {
            return
        }

        var nextCapacity = max(storage.count, 1)
        while nextCapacity < requiredCapacity {
            if nextCapacity > Int.max / 2 {
                nextCapacity = requiredCapacity
                break
            }
            nextCapacity *= 2
        }

        var nextStorage = [Float](repeating: 0, count: nextCapacity)
        if count > 0 && !storage.isEmpty {
            let firstSampleCount = min(count, storage.count - head)
            nextStorage.replaceSubrange(
                0..<firstSampleCount,
                with: storage[head..<(head + firstSampleCount)]
            )

            let remainingSampleCount = count - firstSampleCount
            if remainingSampleCount > 0 {
                nextStorage.replaceSubrange(
                    firstSampleCount..<(firstSampleCount + remainingSampleCount),
                    with: storage[0..<remainingSampleCount]
                )
            }
        }

        storage = nextStorage
        head = 0
    }
}
