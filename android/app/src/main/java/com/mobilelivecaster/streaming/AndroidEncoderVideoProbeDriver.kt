package com.mobilelivecaster.streaming

internal sealed interface AndroidEncoderVideoProbeOutput {
    data object TryAgainLater : AndroidEncoderVideoProbeOutput
    data class FormatChanged(val width: Int, val height: Int, val frameRate: Double) : AndroidEncoderVideoProbeOutput
    data class Buffer(
        val sizeBytes: Int,
        val codecConfig: Boolean,
        val endOfStream: Boolean,
        val presentationTimeUs: Long
    ) : AndroidEncoderVideoProbeOutput
}

internal interface AndroidEncoderVideoProbePort {
    fun nanoTime(): Long
    fun submitFrame()
    fun signalEndOfInputStream()
    fun dequeue(timeoutUs: Long): AndroidEncoderVideoProbeOutput
}

internal object AndroidEncoderVideoProbeDriver {
    private const val BUDGET_NANOS = 1_500_000_000L
    private const val INPUT_WINDOW_NANOS = 1_100_000_000L
    private const val DEQUEUE_TIMEOUT_US = 20_000L

    fun run(port: AndroidEncoderVideoProbePort): AndroidEncoderVideoOutputObservation {
        val startedAt = port.nanoTime()
        // A second hardware-canvas post can block across the EOS window.
        port.submitFrame()
        var inputEnded = false
        var observation = AndroidEncoderVideoOutputObservation()
        while (true) {
            val elapsed = port.nanoTime() - startedAt
            if (elapsed >= BUDGET_NANOS) break

            // If a dequeue returns late, send EOS at the next opportunity within the shared budget.
            if (!inputEnded && observation.encodedOutputCount == 0L &&
                elapsed >= INPUT_WINDOW_NANOS
            ) {
                port.signalEndOfInputStream()
                inputEnded = true
                continue
            }

            // This final clock sample is the logical dequeue admission point.
            val admittedAt = port.nanoTime() - startedAt
            val remainingUs = (BUDGET_NANOS - admittedAt) / 1_000L
            if (remainingUs <= 0L) break
            if (elapsed < INPUT_WINDOW_NANOS && admittedAt >= INPUT_WINDOW_NANOS) continue
            val waitUs = if (admittedAt < INPUT_WINDOW_NANOS) {
                minOf(DEQUEUE_TIMEOUT_US, remainingUs, (INPUT_WINDOW_NANOS - admittedAt + 999L) / 1_000L)
            } else {
                minOf(DEQUEUE_TIMEOUT_US, remainingUs)
            }
            when (val output = port.dequeue(waitUs)) {
                is AndroidEncoderVideoProbeOutput.Buffer -> {
                    if (output.sizeBytes > 0 && !output.codecConfig) {
                        observation = observation.recordEncodedOutput(output.presentationTimeUs)
                    }
                    if (output.endOfStream) break
                }
                is AndroidEncoderVideoProbeOutput.FormatChanged -> {
                    observation = observation.copy(
                        formatObserved = true,
                        width = output.width,
                        height = output.height,
                        nominalFrameRate = output.frameRate
                    )
                }
                AndroidEncoderVideoProbeOutput.TryAgainLater -> Unit
            }
            if (observation.formatObserved && observation.encodedOutputCount > 0L) break
        }
        return observation
    }
}
