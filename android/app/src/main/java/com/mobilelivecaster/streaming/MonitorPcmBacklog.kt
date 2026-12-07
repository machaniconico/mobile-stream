package com.mobilelivecaster.streaming

internal class MonitorPcmBacklog(
    capacityBytes: Int,
    private val frameSizeBytes: Int
) {
    init {
        require(frameSizeBytes > 0) { "PCM frame size must be positive" }
        require(capacityBytes >= frameSizeBytes) { "Monitor backlog must contain at least one PCM frame" }
    }

    val capacityBytes = capacityBytes - capacityBytes % frameSizeBytes

    private val buffer = ByteArray(this.capacityBytes)
    private var readIndex = 0
    private var writeIndex = 0
    private var bufferedBytes = 0

    fun enqueue(source: ByteArray, length: Int = source.size): Int {
        var alignedLength = length.coerceIn(0, source.size)
        alignedLength -= alignedLength % frameSizeBytes
        if (alignedLength == 0) {
            return 0
        }

        var droppedBytes = 0
        var sourceOffset = 0
        if (alignedLength >= buffer.size) {
            droppedBytes = bufferedBytes + alignedLength - buffer.size
            sourceOffset = alignedLength - buffer.size
            alignedLength = buffer.size
            resetIndices()
        } else {
            val overflowBytes = (bufferedBytes + alignedLength - buffer.size).coerceAtLeast(0)
            if (overflowBytes > 0) {
                droppedBytes = discard(overflowBytes)
            }
        }

        copyIntoRing(source, sourceOffset, alignedLength)
        bufferedBytes += alignedLength
        return droppedBytes
    }

    fun peek(destination: ByteArray): Int {
        var bytesToCopy = minOf(destination.size, bufferedBytes)
        bytesToCopy -= bytesToCopy % frameSizeBytes
        if (bytesToCopy == 0) {
            return 0
        }
        val firstLength = minOf(bytesToCopy, buffer.size - readIndex)
        buffer.copyInto(destination, 0, readIndex, readIndex + firstLength)
        val remainingLength = bytesToCopy - firstLength
        if (remainingLength > 0) {
            buffer.copyInto(destination, firstLength, 0, remainingLength)
        }
        return bytesToCopy
    }

    fun discard(length: Int): Int {
        val alignedLength = minOf(
            length.coerceAtLeast(0) - length.coerceAtLeast(0) % frameSizeBytes,
            bufferedBytes
        )
        if (alignedLength == 0) {
            return 0
        }
        readIndex = (readIndex + alignedLength) % buffer.size
        bufferedBytes -= alignedLength
        return alignedLength
    }

    fun sizeBytes(): Int = bufferedBytes

    fun clear(): Int = bufferedBytes.also { resetIndices() }

    private fun resetIndices() {
        readIndex = 0
        writeIndex = 0
        bufferedBytes = 0
    }

    private fun copyIntoRing(source: ByteArray, sourceOffset: Int, length: Int) {
        val firstLength = minOf(length, buffer.size - writeIndex)
        source.copyInto(buffer, writeIndex, sourceOffset, sourceOffset + firstLength)
        val remainingLength = length - firstLength
        if (remainingLength > 0) {
            source.copyInto(buffer, 0, sourceOffset + firstLength, sourceOffset + length)
        }
        writeIndex = (writeIndex + length) % buffer.size
    }
}
